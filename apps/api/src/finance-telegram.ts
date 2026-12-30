import { createHash, createHmac, randomBytes, randomUUID, timingSafeEqual } from "node:crypto";
import { currentLegalAcknowledgementsSql, pool, withTransaction, type PoolClient } from "@salarivo/database";
import { buenosAiresDate, emptyFinance, financialPeriod, parseQuickExpense } from "@salarivo/finance";
import type { FastifyInstance, FastifyRequest } from "fastify";
import { financeOwnerGuard, saveBook } from "./finance-routes.ts";
import { FinanceError, parseCommand, type FinanceCommand } from "./finance-validation.ts";

const path = "/api/v1/finance/telegram";
export const telegramWebhook = path + "/webhook";
const secretHeader = "x-telegram-bot-api-secret-token";
const ttl = 10 * 60_000;
const help = "Escribí el importe, el gasto y la cuenta. Por ejemplo, 2500 merienda MP. Revisá el borrador y tocá Guardar o Cancelar. No envíes claves ni números bancarios.";
const hash = (text: string) => createHash("sha256").update(text).digest();
type Options = Parameters<typeof financeOwnerGuard>[0] & { publicOrigin: string; telegramFetch: typeof fetch };
type Payload = Record<string, unknown>;
const object = (value: unknown): value is Payload => !!value && typeof value === "object" && !Array.isArray(value);
const id = (v: unknown): v is number => typeof v === "number" && Number.isSafeInteger(v) && v > 0;

async function provision(token: string, owner: string, { publicOrigin, telegramFetch, ApiError }: Options) {
  if (!publicOrigin.startsWith("https://")) {
    throw new ApiError(503, "TELEGRAM_HTTPS", "La conexión con Telegram necesita HTTPS.");
  }
  // Never surface a request URL, upstream body or transport error. The token is used only here.
  async function call(method: "getMe" | "getWebhookInfo" | "setWebhook", body = {}) {
    let response: unknown;
    try {
      const result = await telegramFetch("https://api.telegram.org/bot" + token + "/" + method, {
        method: "POST", redirect: "error", signal: AbortSignal.timeout(5000),
        headers: { "Content-Type": "application/json" }, body: JSON.stringify(body),
      });
      response = await result.json();
    } catch {
      throw new ApiError(503, "TELEGRAM_UNAVAILABLE", "No pudimos conectar con Telegram. Probá de nuevo.");
    }
    if (!object(response) || response.ok !== true) {
      throw new ApiError(400, "TELEGRAM_FAILED", "Telegram rechazó la conexión. Revisá el token de BotFather.");
    }
    return response.result;
  }
  const bot = await call("getMe");
  if (!object(bot) || bot.is_bot !== true || !id(bot.id) || !token.startsWith(bot.id + ":")
    || typeof bot.username !== "string" || !/^[A-Za-z0-9_]{5,32}$/.test(bot.username)) {
    throw new ApiError(400, "INVALID_BOT", "Revisá el token de BotFather.");
  }
  const url = publicOrigin + telegramWebhook;
  const info = await call("getWebhookInfo");
  if (!object(info) || (info.url !== "" && info.url !== url)) {
    throw new ApiError(409, "BOT_IN_USE", "Ese bot ya usa otra integración. Creá uno nuevo en BotFather.");
  }
  const secret = randomBytes(32).toString("base64url");
  const code = randomBytes(24).toString("base64url");
  const username = bot.username;
  return withTransaction(async client => {
    // Reserve both owner and bot before changing Telegram's endpoint. Roll back on failure.
    const inserted = await client.query(`INSERT INTO finance_telegram
      (user_id,bot_id,username,secret_hash,pair_hash,expires_at)
      VALUES ($1,$2,$3,$4,$5,now()+interval '10 minutes') ON CONFLICT DO NOTHING`,
      [owner, bot.id, username, hash(secret), hash(code)]);
    if (!inserted.rowCount) throw new ApiError(409, "BOT_IN_USE", "Ya existe una conexión para esta cuenta o este bot.");
    if (await call("setWebhook", {
      url, secret_token: secret, allowed_updates: ["message", "callback_query"], max_connections: 1,
    }) !== true) throw new ApiError(503, "TELEGRAM_SETUP", "No pudimos configurar el bot. Probá de nuevo.");
    return invitation(username, code);
  });
}

function invitation(username: string, code: string) {
  return { status: "pending", username, link: "https://t.me/" + username + "?start=" + code };
}

type Event = { chat: number; message: number; at: number } & (
  | { kind: "message"; text: string }
  | { kind: "button"; queryId: string; nonce: string; save: boolean }
);

export function readTelegramEvent(input: unknown, botId: string): Event | null {
  if (!object(input) || !Number.isSafeInteger(input.update_id) || Number(input.update_id) < 0) return null;
  const callback = input.callback_query;
  if (callback !== undefined && (!object(callback) || input.message !== undefined)) return null;
  const msg = callback ? callback.message : input.message;
  if (!object(msg) || !id(msg.message_id) || !id(msg.date) || !object(msg.chat) || msg.chat.type !== "private"
    || !id(msg.chat.id) || !object(msg.from) || msg.forward_origin || msg.forward_date || msg.via_bot
    || msg.sender_chat || msg.business_connection_id || msg.edit_date || msg.is_automatic_forward) return null;
  const from = callback ? callback.from : msg.from;
  if (!object(from) || from.is_bot !== false || from.id !== msg.chat.id) return null;
  const base = { chat: msg.chat.id, message: msg.message_id, at: msg.date * 1000 };
  if (!callback) {
    if (typeof msg.text !== "string" || base.at > Date.now() + 30_000 || base.at < Date.now() - ttl) return null;
    return { ...base, kind: "message", text: msg.text.trim() };
  }
  if (msg.from.is_bot !== true || String(msg.from.id) !== botId || typeof callback.id !== "string"
    || !/^[A-Za-z0-9_-]{1,128}$/.test(callback.id) || typeof callback.data !== "string") return null;
  const action = /^(save|cancel):([a-zA-Z0-9_-]{22})$/.exec(callback.data);
  return action ? { ...base, kind: "button", queryId: callback.id, save: action[1] === "save", nonce: action[2]! } : null;
}

type Draft = { binding: string; expires: number; command: FinanceCommand };
const say = (chat_id: number, text: string) => ({ method: "sendMessage", chat_id, text });

async function preview(client: PoolClient, owner: string, event: Event & { kind: "message" },
  binding: string, drafts: Map<string, Draft>) {
  const { text, chat, at } = event;
  if (text.startsWith("/") || !text) return say(chat, help);
  const book = await client.query("SELECT revision FROM finance_books WHERE user_id = $1 FOR SHARE", [owner]);
  if (!book.rowCount) return say(chat, "Agregá una cuenta en Finanzas antes de cargar gastos.");
  const data = emptyFinance();
  const rows = await client.query(`SELECT collection, id, payload FROM finance_records WHERE user_id = $1
    AND current_version AND collection IN ('accounts','categories','rules','settings') ORDER BY created_at,id`, [owner]);
  for (const row of rows.rows) {
    const list: { id: string }[] = data[row.collection as "accounts" | "categories" | "rules" | "settings"];
    list.push({ ...row.payload, id: row.id });
  }
  const parsed = parseQuickExpense(text, data);
  if (parsed.issue || !parsed.amount || !parsed.label) return say(chat, parsed.issue || help);
  const { label, amount, currency, categoryId } = parsed;
  const accountId = parsed.accountId ?? data.settings[0]?.expenseAccountId;
  const account = data.accounts.find(a => a.id === accountId && a.currency === currency && !a.archived && a.type !== "investment");
  if (!account) return say(chat, "Incluí el nombre de una cuenta activa en " + currency + " o elegí la predeterminada en Finanzas.");
  const instant = new Date(at).toISOString();
  const cut = await client.query(`SELECT 1 FROM finance_records WHERE user_id=$1 AND current_version
    AND collection='balances' AND payload->>'accountId'=$2 AND (payload->>'at')::timestamptz >= $3 LIMIT 1`,
    [owner, account.id, instant]);
  if (cut.rowCount) return say(chat, "Hay un saldo posterior al mensaje. Revisá el gasto en Salarivo para evitar duplicarlo.");
  if (drafts.size >= 1000 || [...drafts.values()].filter(draft => draft.binding === binding).length >= 10) {
    return say(chat, "Hay varios borradores abiertos. Guardá o cancelá uno antes de seguir.");
  }
  const date = buenosAiresDate(instant), movementId = randomUUID();
  const command = parseCommand({ revision: book.rows[0].revision, requestId: randomUUID(), changes: {
    movements: [{ id: movementId, date, period: financialPeriod(date, data.settings), kind: "expense", source: "manual",
      amount, currency, label, accountId, certainty: "confirmed", ...(categoryId && { categoryId }) }],
    payments: [{ id: randomUUID(), movementId, accountId, at: instant, amount }],
  } });
  const nonce = randomBytes(16).toString("base64url");
  drafts.set(nonce, { binding, expires: Date.now() + ttl, command });
  const shown = amount.replace(".", ",").replace(/\B(?=(\d{3})+,)/g, ".");
  const via = parsed.accountId ? "Cuenta indicada" : "Cuenta predeterminada";
  return {
    ...say(chat, label + " · " + currency + " " + shown + "\n" + via + " · " + date.split("-").reverse().join("/") +
      "\n¿Lo guardás como gasto pagado? Tenés 10 minutos."),
    reply_markup: { inline_keyboard: [[
      { text: "Guardar", callback_data: "save:" + nonce }, { text: "Cancelar", callback_data: "cancel:" + nonce },
    ]] },
  };
}

async function receive(client: PoolClient, secret: string, body: unknown, drafts: Map<string, Draft>, ApiError: Options["ApiError"]) {
  const digest = hash(secret);
  const result = await client.query(`SELECT t.*, t.expires_at > now() AS valid,
      u.status='ACTIVE' AND u.deleted_at IS NULL AND ${currentLegalAcknowledgementsSql("u")}
      AND EXISTS (SELECT 1 FROM auth_accounts a WHERE a.user_id=u.id AND a.provider='GOOGLE')
      AND (u.role <> 'ADMIN' OR EXISTS (SELECT 1 FROM mfa_factors m WHERE m.user_id=u.id AND m.status='ACTIVE')) AS enabled
    FROM finance_telegram t JOIN users u ON u.id=t.user_id
    WHERE t.secret_hash=$1 FOR UPDATE OF t FOR SHARE OF u`, [digest]);
  const link = result.rows[0];
  if (!link) throw new ApiError(401, "INVALID_WEBHOOK", "Conexión no autorizada.");
  if (!link.enabled) return {};
  const event = readTelegramEvent(body, link.bot_id);
  if (!event) return {};
  const owner = link.user_id;
  const chatHash = createHmac("sha256", secret).update(String(event.chat)).digest();
  if (!link.chat_hash) {
    if (!link.valid || event.kind !== "message" || !/^\/start [\w-]{32}$/.test(event.text)
      || !timingSafeEqual(hash(event.text.slice(7)), link.pair_hash)) return {};
    await client.query(`UPDATE finance_telegram SET chat_hash=$2, linked_at=now(), pair_hash=NULL,
      expires_at=NULL, last_message_id=$3 WHERE user_id=$1`, [owner, chatHash, event.message]);
    return say(event.chat, "Vinculaste este chat con Salarivo. " + help);
  }
  if (!timingSafeEqual(chatHash, link.chat_hash)) return {};
  const binding = digest.toString("hex");
  if (event.kind === "message") {
    if (event.message <= Number(link.last_message_id)) return {};
    await client.query("UPDATE finance_telegram SET last_message_id=$2 WHERE user_id=$1", [owner, event.message]);
    return preview(client, owner, event, binding, drafts);
  }
  const draft = drafts.get(event.nonce);
  if (!draft || draft.binding !== binding || draft.expires <= Date.now()) {
    return { method: "answerCallbackQuery", callback_query_id: event.queryId,
      text: "El borrador venció o ya se procesó. Revisá tus movimientos antes de reenviarlo." };
  }
  // The link is locked for the whole transaction. A replay cannot consume the same button twice.
  drafts.delete(event.nonce);
  const edit = (text: string) => ({ method: "editMessageText", chat_id: event.chat, message_id: event.message,
    text, reply_markup: { inline_keyboard: [] } });
  if (!event.save) return edit("Cancelado. No se registró el gasto.");
  try {
    const saved = await saveBook(client, owner, draft.command, false);
    return saved ? edit("Gasto guardado en Salarivo.") : edit("Tus datos cambiaron. No se guardó. Volvé a enviar el gasto.");
  } catch (error) {
    if (error instanceof FinanceError) return edit("No se guardó el gasto. Revisá los datos en Salarivo.");
    throw error;
  }
}

export function registerTelegramRoutes(app: FastifyInstance, options: Options) {
  const { ApiError } = options;
  const preHandler = financeOwnerGuard(options);
  const drafts = new Map<string, Draft>();
  const purge = setInterval(() => {
    for (const [nonce, draft] of drafts) if (draft.expires <= Date.now()) drafts.delete(nonce);
  }, 15_000);
  purge.unref();
  app.addHook("onClose", async () => { clearInterval(purge); drafts.clear(); });

  app.get(path, { preHandler }, async request => {
    const result = await pool.query("SELECT username, linked_at FROM finance_telegram WHERE user_id=$1", [request.authUser!.id]);
    const link = result.rows[0];
    return { data: link ? { status: link.linked_at ? "connected" : "pending", username: link.username }
      : { status: "disconnected" } };
  });
  app.post(path, { preHandler, bodyLimit: 1024, config: { rateLimit: { max: 12, timeWindow: "1 minute" } } }, async request => {
    const owner = request.authUser!.id;
    const body = request.body;
    if (object(body) && body.action === "disconnect") {
      const removed = await pool.query("DELETE FROM finance_telegram WHERE user_id=$1 RETURNING secret_hash", [owner]);
      const binding = removed.rows[0]?.secret_hash.toString("hex");
      for (const [nonce, draft] of drafts) if (draft.binding === binding) drafts.delete(nonce);
      return { data: { status: "disconnected" } };
    }
    if (object(body) && body.action === "renew") {
      const code = randomBytes(24).toString("base64url");
      const pending = await pool.query(`UPDATE finance_telegram SET pair_hash=$2, expires_at=now()+interval '10 minutes'
        WHERE user_id=$1 AND chat_hash IS NULL RETURNING username`, [owner, hash(code)]);
      if (!pending.rowCount) throw new ApiError(409, "PAIRING_CHANGED", "Actualizá el estado de la vinculación.");
      return { data: invitation(pending.rows[0].username, code) };
    }
    if (!object(body) || body.action !== "connect" || typeof body.token !== "string"
      || !/^[1-9]\d{4,15}:[a-zA-Z0-9_-]{30,64}$/.test(body.token)) {
      throw new ApiError(400, "INVALID_TOKEN", "Revisá el token de BotFather.");
    }
    return { data: await provision(body.token, owner, options) };
  });

  app.post(telegramWebhook, { bodyLimit: 32 * 1024, onRequest: verifyHeader }, async request => {
    const secret = request.headers[secretHeader] as string;
    return withTransaction(client => receive(client, secret, request.body, drafts, ApiError));
  });

  async function verifyHeader(request: FastifyRequest) {
    const secret = request.headers[secretHeader];
    if (request.url !== telegramWebhook || request.headers.cookie !== undefined || request.headers.origin !== undefined
      || typeof secret !== "string" || !/^[a-zA-Z0-9_-]{43}$/.test(secret)) {
      throw new ApiError(401, "INVALID_WEBHOOK", "Conexión no autorizada.");
    }
  }
}
