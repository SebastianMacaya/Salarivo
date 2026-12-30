import { createHash, createHmac, randomBytes, randomUUID, timingSafeEqual } from "node:crypto";
import { currentLegalAcknowledgementsSql, pool, withTransaction, type PoolClient } from "@salarivo/database";
import { buenosAiresDate, emptyFinance, financialPeriod, findInstitution, initialRecordLimit, matchInstitution, parseQuickExpense, parseQuickPayment,
  pendingRentPayments, pendingServicePayments, quickPayment, receiptPayments, suggestCategory, suggestReceiptPayments, type FinanceChanges } from "@salarivo/finance";
import type { FastifyInstance, FastifyRequest } from "fastify";
import { submitTicketCrop } from "./telegram-ticket-ocr.ts";
import { readTelegramReceipt, servicePattern } from "./telegram-receipt.ts";
import { advanceMenu, periodMenu, receiptMenu, renderMenu, serviceName, type MenuAction, type PaymentDisplay, type ReceiptMatch, type ReceiptMenu } from "./telegram-receipt-menu.ts";
import { botToken, object, openPhotoToken, protectToken, selectPhoto, telegramClient, TelegramPhotoQueue, type Photo } from "./telegram-photos.ts";
import { financeOwnerGuard, saveBook } from "./finance-routes.ts";
import { paymentsWithReceipt, savePaymentProof, type PaymentProof, type ReceiptStorage } from "./finance-attachments.ts";
import { FinanceError, parseCommand, type FinanceCommand } from "./finance-validation.ts";

const path = "/api/v1/finance/telegram";
export const telegramWebhook = path + "/webhook";
const secretHeader = "x-telegram-bot-api-secret-token";
const ttl = 10 * 60_000;
const help = "Para un gasto nuevo, escribí «2500 merienda MP».\nPara un pendiente, «ya pagué la luz con MP». Si pagaste una parte, «pagué 5000 de luz MP». Podés indicar el período con MM/AAAA.\nRevisá y confirmá el borrador. Solo se registra en Salarivo. No envíes claves ni números bancarios.";
const hash = (text: string) => createHash("sha256").update(text).digest();
type Options = Parameters<typeof financeOwnerGuard>[0] & {
  publicOrigin: string; telegramFetch: typeof fetch; telegramReceipt: typeof readTelegramReceipt;
  attachments: ReceiptStorage; telegramProofPdf(bytes: Buffer): Promise<Buffer>;
};
type Receipt = NonNullable<Awaited<ReturnType<typeof readTelegramReceipt>>>;
type PhotoInput = Receipt & { file: Photo; digest: Buffer };
type Proof = PaymentProof & Pick<PhotoInput, "file" | "digest">;
type Picker = Pick<Proof, "file" | "digest" | "revision"> & { menu: ReceiptMenu; message?: number };
const id = (v: unknown): v is number => typeof v === "number" && Number.isSafeInteger(v) && v > 0;

async function validateBot(token: string, options: Options) {
  const { publicOrigin, ApiError } = options;
  if (!publicOrigin.startsWith("https://")) {
    throw new ApiError(503, "TELEGRAM_HTTPS", "La conexión con Telegram necesita HTTPS.");
  }
  const { call } = telegramClient(token, options);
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
  return { call, url, username: bot.username, botId: bot.id, active: info.url === url };
}

async function provision(token: string, owner: string, options: Options) {
  const { ApiError } = options;
  const { call, url, username, botId } = await validateBot(token, options);
  const secret = randomBytes(32).toString("base64url");
  const code = randomBytes(24).toString("base64url");
  return withTransaction(async client => {
    // Reserve both owner and bot before changing Telegram's endpoint. Roll back on failure.
    const inserted = await client.query(`INSERT INTO finance_telegram
      (user_id,bot_id,username,secret_hash,pair_hash,expires_at)
      VALUES ($1,$2,$3,$4,$5,now()+interval '10 minutes') ON CONFLICT DO NOTHING`,
      [owner, botId, username, hash(secret), hash(code)]);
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
  | { kind: "contact"; phone: string }
  | { kind: "photo"; file: Photo | null; text: string }
  | { kind: "button"; queryId: string; nonce: string; edited: boolean; action: "save" | "cancel" | MenuAction }
);

export function readTelegramEvent(input: unknown, botId: string): Event | null {
  if (!object(input) || !Number.isSafeInteger(input.update_id) || Number(input.update_id) < 0) return null;
  const callback = input.callback_query;
  if (callback !== undefined && (!object(callback) || input.message !== undefined)) return null;
  const msg = callback ? callback.message : input.message;
  if (!object(msg) || !id(msg.message_id) || !id(msg.date) || !object(msg.chat) || msg.chat.type !== "private"
    || !id(msg.chat.id) || !object(msg.from) || msg.forward_origin || msg.forward_date || msg.via_bot
    || msg.sender_chat || msg.business_connection_id || (!callback && msg.edit_date) || msg.is_automatic_forward) return null;
  const from = callback ? callback.from : msg.from;
  if (!object(from) || from.is_bot !== false || from.id !== msg.chat.id) return null;
  const base = { chat: msg.chat.id, message: msg.message_id, at: msg.date * 1000 };
  if (!callback) {
    if (base.at > Date.now() + 30_000 || base.at < Date.now() - ttl) return null;
    if (msg.contact !== undefined) {
      const c = msg.contact;
      if (!object(c) || c.user_id !== from.id || typeof c.phone_number !== "string"
        || !/^\+?[1-9]\d{6,14}$/.test(c.phone_number) || msg.text || msg.photo) return null;
      return { ...base, kind: "contact", phone: c.phone_number.replace(/^\+/, "") };
    }
    if (msg.photo !== undefined) {
      if (!Array.isArray(msg.photo) || msg.text || (msg.caption !== undefined && typeof msg.caption !== "string")) return null;
      return { ...base, kind: "photo", file: selectPhoto(msg.photo), text: msg.caption?.trim() ?? "" };
    }
    if (typeof msg.text !== "string") return null;
    return { ...base, kind: "message", text: msg.text.trim() };
  }
  if (msg.from.is_bot !== true || String(msg.from.id) !== botId || typeof callback.id !== "string"
    || !/^[A-Za-z0-9_-]{1,128}$/.test(callback.id) || typeof callback.data !== "string") return null;
  const [action, nonce, index, extra] = callback.data.split(":", 4);
  if (!nonce || !/^[a-zA-Z0-9_-]{22}$/.test(nonce) || extra !== undefined) return null;
  const button = { ...base, kind: "button" as const, queryId: callback.id, edited: !!msg.edit_date, nonce };
  if (action === "pick" && index && /^(0|[1-9]\d{0,2})$/.test(index)) return { ...button, action: Number(index) };
  if (index !== undefined) return null;
  if (action === "save" || action === "cancel" || action === "next" || action === "prev" || action === "back") return { ...button, action };
  return null;
}

type Draft = { binding: string; expires: number; payment: boolean } &
  ({ photo: Proof | Picker } | { photo?: never; command: FinanceCommand });
type State = {
  drafts: Map<string, Draft>;
  pending: Map<string, { token: Buffer; expires: number }>;
  queue: TelegramPhotoQueue;
  confirmations: TelegramPhotoQueue;
};
function forgetActivation(state: State, binding: string) {
  state.pending.get(binding)?.token.fill(0);
  state.pending.delete(binding);
}
function revoke(state: State, binding: string, all: boolean) {
  forgetActivation(state, binding);
  state.queue.cancel(binding);
  state.confirmations.cancel(binding);
  for (const [nonce, draft] of state.drafts) {
    if (draft.binding === binding && (all || draft.photo)) state.drafts.delete(nonce);
  }
}
const say = (chat_id: number, text: string) => ({ method: "sendMessage", chat_id, text });
const shown = (amount: string) => amount.replace(".", ",").replace(/\B(?=(\d{3})+,)/g, ".");
const month = (period: string) => period.split("-").reverse().join("/");

// Look up actual payment dates, independent of billing periods or the default account.
// Never truncate matching groups, consult payroll or use the amount alone as evidence.
async function identifyReceipt(client: PoolClient, owner: string, receipt: Receipt, instant: string) {
  const { clues, currency, amount } = receipt;
  if (!clues || clues.ambiguous || (clues.date && clues.date > buenosAiresDate(instant))) return "review";
  const day = 86_400_000;
  // Keep a UTC margin around a printed date. The domain checks the exact local day.
  const from = clues.date ? Date.parse(clues.date) - day : Date.parse(instant) - 31 * day;
  const to = clues.date ? Math.min(Date.parse(instant), Date.parse(clues.date) + 2 * day) : Date.parse(instant);
  const records = await client.query(`SELECT p.id, p.payload, m.id AS movement_id, m.payload AS movement
    FROM finance_records p JOIN finance_records m ON m.user_id=p.user_id AND m.current_version
      AND m.collection='movements' AND m.id::text=p.payload->>'movementId'
    WHERE p.user_id=$1 AND p.current_version AND p.collection='payments'
      AND p.payload->>'at' BETWEEN $2 AND $3 AND p.payload->>'reversed' IS DISTINCT FROM 'true'
      AND (p.payload->>'rent'='true' OR (p.payload->>'amount')::numeric=$4::numeric)
      AND m.payload->>'currency'=$5 AND m.payload->>'kind' IN ('expense','statement','loan')
    LIMIT $6`, [owner, new Date(from).toISOString(), new Date(to).toISOString(), amount, currency, initialRecordLimit + 1]);
  if (records.rows.length > initialRecordLimit) return "review";
  const result = suggestReceiptPayments({
    payments: records.rows.map(r => ({ ...r.payload, id: r.id })),
    movements: records.rows.map(r => ({ ...r.movement, id: r.movement_id })),
  }, { currency, amount, at: instant, ...(clues.date && { date: clues.date }) }, clues.match, clues.matchService);
  if (result && result !== "review") return result;
  // An exact existing match always wins, even when its receipt is already attached.
  if (clues.rent) return "rent";
  if (clues.matchService) return "service";
  if (result) return result;
  // Keep the existing new-expense preview for recognizable shop tickets only.
  if (clues.paymentDocument || !receipt.label || (clues.date && clues.date !== buenosAiresDate(instant))) return "review";
}

async function preview(client: PoolClient, owner: string, event: Event & { kind: "message" | "photo" },
  binding: string, drafts: Map<string, Draft>, verified: boolean, receipt?: PhotoInput, assisted = false) {
  const { text, chat, at } = event;
  if ((text.startsWith("/") && !/^\/pago\b/i.test(text)) || (!text && !receipt)) return say(chat, help);
  const book = await client.query(`SELECT b.revision, t.payment_details FROM finance_books b
    JOIN finance_telegram t ON t.user_id=b.user_id WHERE b.user_id=$1 FOR SHARE OF b`, [owner]);
  if (!book.rowCount) return say(chat, "Agregá una cuenta en Finanzas antes de cargar gastos.");
  if (receipt && !verified) return say(chat, verifyHelp);
  let instant = new Date(at).toISOString();
  if (drafts.size >= 1000 || [...drafts.values()].filter(draft => draft.binding === binding).length >= 10) {
    return say(chat, "Hay varios borradores abiertos. Guardá o cancelá uno antes de seguir.");
  }
  const photoNote = assisted ? "GLM-OCR ayudó a leer el total. Revisalo.\n" : receipt ? "Leí el ticket. Revisá el total.\n" : "";
  const revision: number = book.rows[0].revision;
  function choose(menu: ReceiptMenu, photo: PhotoInput) {
    const nonce = randomBytes(16).toString("base64url");
    const picker: Picker = { revision, file: photo.file, digest: photo.digest, menu };
    drafts.set(nonce, { binding, payment: true, expires: Date.now() + ttl, photo: picker });
    return { picker, nonce, message: { chat_id: chat, ...renderMenu(menu, nonce) } };
  }
  function offer(prompt: string, action: "expense" | "payment" | "attach",
    command?: FinanceCommand, payments = command?.changes.payments) {
    const nonce = randomBytes(16).toString("base64url");
    const common = { binding, payment: action !== "expense", expires: Date.now() + ttl };
    const button = { expense: "Guardar", payment: "Registrar pago", attach: "Adjuntar comprobante" }[action];
    if (receipt && payments?.length) {
      drafts.set(nonce, { ...common, photo: { revision, digest: receipt.digest, file: receipt.file,
        payments: payments.map(({ id, movementId }) => ({ id, movementId })), ...(command && { command }) } });
      prompt += "\nAl confirmar, la foto se adjunta al pago como PDF privado. Podrás verlo cuando pase la revisión.";
    } else if (command && !receipt) drafts.set(nonce, { ...common, command });
    else return say(chat, "Revisá el pago en Salarivo. No se guardó nada.");
    return {
      ...say(chat, photoNote + prompt + " Tenés 10 minutos."),
      reply_markup: { inline_keyboard: [[
        { text: button, callback_data: "save:" + nonce }, { text: "Cancelar", callback_data: "cancel:" + nonce },
      ]] },
    };
  }
  async function attach(matches: ReceiptMatch[], photo: PhotoInput) {
    const ids = matches.flatMap(m => m.payments.map(p => p.id));
    if (ids.length > initialRecordLimit) return say(chat, "Hay demasiadas coincidencias. Revisá el pago en Salarivo.");
    const covered = await paymentsWithReceipt(client, owner, ids);
    const available = matches.filter(m => m.payments.every(p => !covered.has(p.id)));
    if (!available.length) {
      return say(chat, (matches.length === 1 ? "El pago ya tiene un comprobante." : "Todos esos pagos ya tienen comprobante.") +
        " No se guardó otra copia.");
    }
    const total = photo.currency + " " + shown(photo.amount);
    if (available.length === 1) {
      const { payments, period, hint } = available[0]!;
      return offer((text ? "" : "Pago sugerido · ") + hint + " · " + month(period) + "\n" + total +
        " · Pago del " + buenosAiresDate(payments[0]!.at).split("-").reverse().join("/") +
        "\n¿Adjuntás la foto a este pago ya registrado? Tu saldo queda igual.", "attach", undefined, payments);
    }
    available.sort((a, b) => b.payments[0]!.at.localeCompare(a.payments[0]!.at));
    // A payment may come from a different account than the bill or today's default.
    // Read only display fields, under the same verified binding lock as the preview.
    const sources = await client.query<PaymentDisplay>(`SELECT p.id, a.payload->>'type' AS type,
        CASE WHEN t.payment_details THEN a.payload->>'label' END AS account,
        CASE WHEN t.payment_details THEN a.payload->>'institutionId' END AS institution,
        CASE WHEN t.payment_details THEN m.payload->>'label' END AS concept
      FROM finance_records p
      JOIN finance_telegram t ON t.user_id=p.user_id
      JOIN finance_records a ON a.user_id=p.user_id AND a.current_version AND a.collection='accounts'
        AND a.id=(p.payload->>'accountId')::uuid
      JOIN finance_records m ON m.user_id=p.user_id AND m.current_version AND m.collection='movements'
        AND m.id=(p.payload->>'movementId')::uuid
      WHERE p.user_id=$1 AND p.current_version AND p.collection='payments' AND p.id=ANY($2::uuid[])`,
      [owner, available.map(m => m.payments[0]!.id)]);
    const menu = receiptMenu(photoNote + total, available, new Map(sources.rows.map(row => [row.id, row])),
      photo.currency, shown(photo.amount));
    return choose(menu, photo);
  }
  let bill: PhotoInput | undefined;
  if (receipt && !text) {
    const suggestion = await identifyReceipt(client, owner, receipt, instant);
    if (suggestion === "review") return say(chat, "Leí " + receipt.currency + " " + shown(receipt.amount) +
      ". No pude identificar un único pago. Reenviá la foto con «Comprobante de» y el nombre del gasto, por ejemplo «Comprobante de luz». " +
      "Podés agregar el período MM/AAAA. Para un gasto nuevo, escribí «merienda MP» en la foto. No se guardó nada.");
    if (suggestion === "rent" || suggestion === "service") {
      bill = receipt;
      // The execution day and the month being settled are independent. Keep the message's local time.
      if (bill.clues?.date) {
        instant = new Date(at + Date.parse(bill.clues.date) - Date.parse(buenosAiresDate(instant))).toISOString();
      }
    } else if (suggestion) return attach(suggestion, receipt);
  }
  const data = emptyFinance();
  const rows = await client.query(`SELECT collection, id, payload FROM finance_records WHERE user_id = $1
    AND current_version AND (collection IN ('accounts','settings') OR (NOT $2::boolean AND collection IN ('categories','rules')))
    ORDER BY created_at,id`, [owner, !!bill]);
  for (const row of rows.rows) {
    const list: { id: string }[] = data[row.collection as "accounts" | "categories" | "rules" | "settings"];
    list.push({ ...row.payload, id: row.id });
  }
  const proofLabel = /^(?:adjuntar?\s+)?comprobante(?:\s+de\s+pago)?(?=\s|$)/i;
  const attachOnly = proofLabel.test(text);
  const proofHelp = "Para adjuntar sin registrar otro pago, escribí «Comprobante de» y el nombre del gasto en la foto, por ejemplo «Comprobante de luz». Podés agregar el período MM/AAAA.";
  if (attachOnly ? !receipt : /\b(?:comprobante|adjuntar?)\b/i.test(text)) return say(chat, proofHelp);
  const payment: ReturnType<typeof parseQuickPayment> = bill ? { label: bill.clues?.rent ? "alquiler" : "servicio", amount: "", currency: bill.currency }
    : parseQuickPayment(attachOnly ? text.replace(proofLabel, "pagué") : text, data, receipt?.currency);
  if (payment && !verified) return say(chat, verifyHelp);
  const parsed = payment ?? parseQuickExpense(receipt ? receipt.currency + " " + receipt.amount + " " + text : text, data);
  if (receipt && (parsed.issue || (payment ? !!parsed.amount : parsed.amount !== receipt.amount) || parsed.currency !== receipt.currency)) {
    if (attachOnly) return say(chat, proofHelp);
    return say(chat, "Usá el pie de foto solo para el detalle y la cuenta, por ejemplo, merienda MP. No se guardó el gasto.");
  }
  if (receipt && !parsed.label) {
    parsed.label = receipt.label ?? "Compra";
    const suggested = suggestCategory(data, parsed.label);
    if (suggested) parsed.categoryId = suggested;
  }
  if (parsed.issue || (!payment && !parsed.amount) || !parsed.label) return say(chat, parsed.issue || help);
  const { label, currency, categoryId } = parsed;
  // A transfer issuer can narrow a new payment to one account. Never fall back to
  // another bank or apply this hint to a receipt for an already recorded payment.
  const origin = payment && !attachOnly && !parsed.accountId ? receipt?.origin : undefined;
  const accountId = parsed.accountId ?? data.settings[0]?.expenseAccountId;
  const candidates = data.accounts.filter(a => a.currency === currency && !a.archived && a.type !== "investment" &&
    (origin ? (!a.type || a.type === "bank") && (a.institutionId ?? matchInstitution(a.bank || a.label)?.id) === origin
      : a.id === accountId));
  const account = candidates.length === 1 ? candidates[0] : undefined;
  const bank = origin && (findInstitution(origin)?.name ?? origin);
  if (origin && !account) {
    return say(chat, "No pude identificar una única cuenta de " + bank + " en " + currency +
      ". Reenviá la foto con el nombre de la cuenta en el pie o revisá el pago en Salarivo. No se guardó nada.");
  }
  if (receipt && !account && !attachOnly) {
    if (bill?.clues?.matchService) return say(chat, "No pude identificar un único pago. Para registrar un servicio necesitás una cuenta en " +
      currency + ". Indicá el servicio y la cuenta en el pie de foto, por ejemplo «Pagué luz MP». No se guardó nada.");
    if (bill) return say(chat, "Detecté un alquiler. Reenviá la foto con «Pago alquiler» y el nombre de la cuenta en " +
      currency + ". No se guardó nada.");
    return say(chat, "Leí " + currency + " " + shown(receipt.amount) +
      ". Falta la cuenta. Mandá la foto con el nombre de tu cuenta o escribí el gasto completo. No se guardó.");
  }
  if (!attachOnly) {
    if (!account) return say(chat, "Incluí el nombre de una cuenta activa en " + currency + " o elegí la predeterminada en Finanzas.");
    const cut = await client.query(`SELECT 1 FROM finance_records WHERE user_id=$1 AND current_version
      AND collection='balances' AND payload->>'accountId'=$2 AND (payload->>'at')::timestamptz >= $3 LIMIT 1`,
      [owner, account.id, instant]);
    if (cut.rowCount) return say(chat, "Hay un saldo posterior al mensaje. Revisá el gasto en Salarivo para evitar duplicarlo.");
  }
  const date = buenosAiresDate(instant);
  const period = payment?.period ?? financialPeriod(date, data.settings);
  const via = parsed.accountId ? "Cuenta indicada" : bank ? bank + " según comprobante" : "Cuenta predeterminada";
  const when = via + " · " + date.split("-").reverse().join("/");
  if (bill && account) {
    const service = bill.clues?.matchService;
    // Joint bills require every component. A separate service cannot absorb rent,
    // a loan or card charges. Never present a month from a truncated result.
    const records = await client.query(`WITH bills AS (
        SELECT collection, id, payload FROM finance_records
        WHERE user_id=$1 AND current_version AND collection='movements'
          AND payload->>'kind'='expense' AND payload->>'currency'=$2 AND CASE WHEN $4::boolean THEN
            payload->>'cardId' IS NULL AND payload->>'loanId' IS NULL AND payload->>'certainty'='confirmed'
            AND (payload->>'amount')::numeric >= $5::numeric AND (
              (payload#>>'{housing,joint}'='false' AND payload#>>'{housing,part}' IN ('service','fee')) OR
              (payload->'housing' IS NULL AND (trim(lower(payload->>'group'))='servicios'
                OR concat_ws(' ',payload->>'label',payload->>'merchant') ~* $6)))
          ELSE (
            payload#>>'{housing,joint}'='true' OR (payload->'housing' IS NULL AND
              (payload->>'group' ILIKE '%alquiler%' OR payload->>'group' ILIKE '%vivienda%'
               OR payload->>'label' ILIKE '%alquiler%'))) END
        LIMIT $3
      )
      SELECT * FROM bills UNION ALL
      SELECT collection, id, payload FROM finance_records WHERE user_id=$1 AND current_version
        AND collection='payments' AND payload->>'movementId' IN (SELECT id::text FROM bills)
      LIMIT $3`, [owner, currency, initialRecordLimit + 1, !!service, bill.amount, servicePattern]);
    if (records.rows.length > initialRecordLimit) {
      return say(chat, "Hay demasiados registros. Indicá en la foto qué pagaste y el mes, por ejemplo «Pago " +
        (service ? "luz" : "alquiler") + " MM/AAAA».");
    }
    for (const row of records.rows) {
      const list: { id: string }[] = data[row.collection as "payments" | "movements"];
      list.push({ ...row.payload, id: row.id });
    }
    const request = { amount: bill.amount, currency, accountId: account.id, at: instant };
    const matches = service
      ? pendingServicePayments(data, request, service, randomUUID).map(({ hint, label, ...rest }) =>
        ({ ...rest, concept: serviceName(hint, book.rows[0].payment_details ? label : undefined) }))
      : pendingRentPayments(data, request, randomUUID);
    if (!matches.length && service) return say(chat, "No pude identificar un único pago por " + currency + " " + shown(bill.amount) +
      ". Revisá si el servicio está pendiente, tiene importe confirmado y se paga aparte del alquiler. No se guardó nada.");
    if (!matches.length) return say(chat, "Detecté un alquiler por " + currency + " " + shown(bill.amount) +
      ". No encontré un mes pendiente compatible con importe confirmado. Revisá Alquileres en Salarivo. No se guardó nada.");
    try {
      const choices = matches.map(({ pending, changes, ...option }) => ({
        ...option, pending: shown(pending), command: parseCommand({ revision, requestId: randomUUID(), changes }),
      }));
      if (choices.length > 1) return choose(periodMenu(service ? "Detecté un pago de servicio." : "Detecté un pago de alquiler.",
        choices, currency, shown(bill.amount), bank || via, date.split("-").reverse().join("/")), bill);
      const only = choices[0]!;
      const status = only.pending === "0,00" ? "Pago total" : "Pago parcial · quedan " + currency + " " + only.pending;
      return offer(("concept" in only ? only.concept : "Alquiler conjunto") + " · " + month(only.period) + "\n" + currency + " " + shown(bill.amount) + " · " + status +
        "\n" + when + "\n¿Registrás el pago de este mes? No se transfiere dinero.", "payment", only.command);
    } catch (error) {
      if (error instanceof FinanceError) return say(chat, "No pude preparar el borrador. Revisá el pago en Salarivo.");
      throw error;
    }
  }
  let changes: FinanceChanges, prompt: string;
  if (payment) {
    // Only the verified chat can look up an obligation. Do not load payroll or income.
    const records = await client.query(`WITH obligations AS (
        SELECT collection, id, payload FROM finance_records
        WHERE user_id=$1 AND current_version AND collection='movements' AND payload->>'currency'=$3
          AND (payload->>'kind'='payoff' OR (payload->>'kind' IN ('expense','statement','loan') AND payload->>'period'=$2))
      )
      SELECT * FROM obligations UNION ALL
      SELECT collection, id, payload FROM finance_records WHERE user_id=$1 AND current_version AND (
        (collection='payments' AND payload->>'movementId' IN (SELECT id::text FROM obligations)) OR
        (collection='cards' AND id::text IN (SELECT payload->>'cardId' FROM obligations)) OR
        (collection='loans' AND id::text IN (SELECT payload->>'loanId' FROM obligations)))`,
      [owner, period, currency]);
    for (const row of records.rows) {
      const list: { id: string }[] = data[row.collection as "payments" | "movements" | "cards" | "loans"];
      list.push({ ...row.payload, id: row.id });
    }
    if (attachOnly && receipt) {
      const existing = receiptPayments(data, { label, period, currency, amount: receipt.amount, at: instant,
        ...(parsed.accountId && { accountId: parsed.accountId }) });
      if (!existing.length) return say(chat, "No encontré un pago por ese importe en " + month(period) +
        ". Revisá el nombre y el período o adjuntá el comprobante desde Salarivo. No se registró otro pago.");
      return attach(existing.map(payments => ({ payments, period, hint: payments[0]!.rent ? "Alquiler conjunto" : label })), receipt);
    }
    if (!account) return say(chat, proofHelp);
    const result = quickPayment(data, { label, period, currency, accountId: account.id, at: instant,
      amount: receipt?.amount ?? payment.amount }, randomUUID);
    if ("issue" in result) return say(chat, "Período " + month(period) + ". " + result.issue);
    changes = result.changes;
    const status = result.pending === "0.00" ? "Pago total" : "Pago parcial · quedan " + currency + " " + shown(result.pending);
    prompt = (result.rental ? "Alquiler conjunto" : label) + " · " + month(period) + "\n" +
      currency + " " + shown(result.amount) + " · " + status + "\n" + when +
      "\n¿Registrás el pago sobre el pendiente? No se transfiere dinero.";
  } else {
    if (!account) return say(chat, proofHelp);
    const { amount } = parsed;
    const movementId = randomUUID();
    changes = {
      movements: [{ id: movementId, date, period, kind: "expense", source: "manual",
        amount, currency, label, accountId: account.id, certainty: "confirmed", ...(categoryId && { categoryId }) }],
      payments: [{ id: randomUUID(), movementId, accountId: account.id, at: instant, amount }],
    };
    prompt = label + " · " + currency + " " + shown(amount) + "\n" + when + "\n¿Lo guardás como gasto pagado?";
  }
  let command: FinanceCommand;
  try { command = parseCommand({ revision: book.rows[0].revision, requestId: randomUUID(), changes }); }
  catch (error) {
    if (error instanceof FinanceError) return say(chat, "No pude preparar el borrador. Revisá la operación en Salarivo.");
    throw error;
  }
  return offer(prompt, payment ? "payment" : "expense", command);
}

async function lockBinding(client: PoolClient, digest: Buffer) {
  const result = await client.query(`SELECT t.*, t.expires_at > now() AS valid,
      t.verify_until > now() AS challenge, t.phone_verified_at > now()-interval '30 days' AS verified,
      u.status='ACTIVE' AND u.deleted_at IS NULL AND ${currentLegalAcknowledgementsSql("u")}
      AND EXISTS (SELECT 1 FROM auth_accounts a WHERE a.user_id=u.id AND a.provider='GOOGLE')
      AND (u.role <> 'ADMIN' OR EXISTS (SELECT 1 FROM mfa_factors m WHERE m.user_id=u.id AND m.status='ACTIVE')) AS enabled
    FROM finance_telegram t JOIN users u ON u.id=t.user_id
    WHERE t.secret_hash=$1 FOR UPDATE OF t FOR SHARE OF u`, [digest]);
  return result.rows[0];
}

type PhotoWork = {
  owner: string; box: Buffer; secret: string;
} & ({ event: Event & { kind: "photo" }; file: Photo; ticketAi: boolean }
  | { event: Event & { kind: "button" }; proof: Proof; expires: number; payment: boolean });

async function processPhoto(job: PhotoWork, options: Options, state: State, log: FastifyInstance["log"]) {
  const { owner, secret, box } = job;
  const digest = hash(secret);
  const chatHash = createHmac("sha256", secret).update(String(job.event.chat)).digest();
  const active = async (client: PoolClient) => {
    const current = await lockBinding(client, digest);
    return current?.enabled && current.user_id === owner && current.verified && current.photo_token?.equals(box)
      && current.chat_hash?.equals(chatHash);
  };
  if (!await withTransaction(active)) return;
  const bot = telegramClient(openPhotoToken(box, secret, owner), options);
  if ("proof" in job) {
    const { proof, event } = job;
    let text: string;
    try {
      if (job.expires <= Date.now()) throw new Error("EXPIRED_PROOF");
      const bytes = await bot.photo(proof.file);
      let pdf: Buffer;
      try {
        if (!timingSafeEqual(proof.digest, createHash("sha256").update(bytes).digest())) throw new Error("PHOTO_CHANGED");
        pdf = await options.telegramProofPdf(bytes);
      } finally { bytes.fill(0); }
      try {
        await savePaymentProof(options.attachments, owner, proof, pdf, active);
      } finally { pdf.fill(0); }
      text = (!proof.command ? "Adjunto al pago existente. " : job.payment ? "Pago registrado en Salarivo. " :
        "Gasto guardado en Salarivo. ") + "Comprobante en revisión. Lo vas a encontrar en Adjuntos del pago.";
    } catch {
      log.warn({ errorCode: "TELEGRAM_PROOF_FAILED" }, "telegram proof failed");
      text = "No pude confirmar la carga del comprobante. Revisá el pago y sus adjuntos en Salarivo antes de reintentar.";
    }
    if (await withTransaction(active)) await bot.call("editMessageText", {
      chat_id: event.chat, message_id: event.message, text, reply_markup: { inline_keyboard: [] },
    });
    return;
  }
  const { event } = job;
  let receipt: PhotoInput | undefined;
  let assisted = false;
  async function readAmount(crop: Buffer) {
    const result = await submitTicketCrop({ owner, binding: digest, box }, crop);
    assisted = !!result;
    return result;
  }
  try {
    const bytes = await bot.photo(job.file);
    try {
      const fingerprint = createHash("sha256").update(bytes).digest();
      const read = await options.telegramReceipt(bytes, job.ticketAi ? readAmount : undefined, !event.text);
      if (read) receipt = { ...read, file: job.file, digest: fingerprint };
    }
    finally { bytes.fill(0); }
  } catch {
    // An unreadable ticket and a failed download both need a manual review, never a guessed total.
  }
  const result = await withTransaction(async client => {
    if (!await active(client)) return;
    if (!receipt || event.at < Date.now() - ttl) {
      return say(event.chat, "No pude confirmar un total único. Enviá una foto clara de un solo ticket o escribí el gasto. No se guardó nada.");
    }
    return preview(client, owner, event, digest.toString("hex"), state.drafts, true, receipt, assisted);
  });
  if (result && "picker" in result) {
    // Only the public message goes to Telegram. Bind every menu action to its original bot message.
    try {
      if (!state.drafts.has(result.nonce)) return;
      const sent = await bot.call("sendMessage", result.message);
      if (object(sent) && id(sent.message_id) && object(sent.chat) && sent.chat.id === event.chat) {
        result.picker.message = sent.message_id;
      }
    } finally {
      if (!result.picker.message) state.drafts.delete(result.nonce);
    }
  } else if (result) {
    const { method: _method, ...message } = result;
    await bot.call("sendMessage", message);
  }
}

const verifyHelp = "Escribí /verificar y compartí tu propio contacto desde el botón para habilitar los gastos.";
async function receive(client: PoolClient, secret: string, body: unknown, state: State, ApiError: Options["ApiError"],
  schedule: (job: PhotoWork) => void) {
  const { drafts } = state;
  const digest = hash(secret);
  const link = await lockBinding(client, digest);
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
  if (event.kind !== "button") {
    if (event.message <= Number(link.last_message_id)) return {};
    await client.query("UPDATE finance_telegram SET last_message_id=$2 WHERE user_id=$1", [owner, event.message]);
    if (event.kind === "message" && event.text === "/verificar") {
      await client.query(`UPDATE finance_telegram SET phone_required=true, verify_until=now()+interval '10 minutes'
        WHERE user_id=$1`, [owner]);
      return {
        ...say(event.chat, "Compartí tu propio contacto para proteger el bot con tu número. Salarivo conserva solo una huella. Tenés 10 minutos."),
        reply_markup: { keyboard: [[{ text: "Verificar mi número", request_contact: true }]],
          resize_keyboard: true, one_time_keyboard: true },
      };
    }
    if (event.kind === "contact") {
      if (!link.challenge) return say(event.chat, verifyHelp);
      const phone = createHmac("sha256", secret).update("phone:" + event.phone).digest();
      if (link.phone_hash && !timingSafeEqual(phone, link.phone_hash)) {
        await client.query("UPDATE finance_telegram SET phone_verified_at=NULL, verify_until=NULL WHERE user_id=$1", [owner]);
        revoke(state, binding, true);
        return say(event.chat, "El contacto no coincide. Se bloquearon los gastos. Revisá la conexión en Salarivo.");
      }
      const pending = state.pending.get(binding);
      const token = pending && pending.expires > Date.now()
        ? protectToken(pending.token.toString("utf8"), secret, owner) : null;
      await client.query(`UPDATE finance_telegram SET phone_hash=$2, phone_verified_at=now(),
        verify_until=NULL, photo_token=COALESCE($3, photo_token) WHERE user_id=$1`, [owner, phone, token]);
      forgetActivation(state, binding);
      const message = token || link.photo_token
        ? "Número verificado. Fotos activas. Mandá la foto sola para buscar un pago registrado o elegir el mes de un alquiler o servicio pendiente. Para un gasto nuevo, escribí «merienda MP» en la foto. Revisá el total antes de confirmar."
        : "Número verificado. Ya podés anotar gastos por texto. Para enviar fotos, activalas en Ajustes de Finanzas.";
      return { ...say(event.chat, message), reply_markup: { remove_keyboard: true } };
    }
  }
  if (link.phone_required && !link.verified) return say(event.chat, verifyHelp);
  if (event.kind === "photo") {
    if (!link.photo_token) return say(event.chat, "Activá las fotos en Finanzas → Ajustes → Gastos por Telegram.");
    if (!event.file || event.text.length > 300) return say(event.chat, "Enviá una sola foto de hasta 4 MB con un pie breve.");
    schedule({ owner, event, file: event.file, box: link.photo_token, secret, ticketAi: link.ticket_ai });
    return say(event.chat, "Estoy leyendo el ticket. Esperá el borrador antes de confirmar.");
  }
  if (event.kind === "message") {
    if (link.photo_token && event.text === "/help") {
      return say(event.chat, help + "\nEnviá la foto sola para buscar un pago registrado. Si hay varios, elegí uno con los botones y tocá «Adjuntar comprobante». Si detecto un alquiler, luz, gas u otro servicio pendiente, podés elegir el mes y tocar «Registrar pago». «Comprobante de luz» precisa cuál. «Pagué luz MP» registra el pago y adjunta la foto. Revisá el total antes de confirmar.");
    }
    return preview(client, owner, event, binding, drafts, link.verified);
  }
  const draft = drafts.get(event.nonce);
  const expired = { method: "answerCallbackQuery", callback_query_id: event.queryId,
    text: "El botón venció o ya se usó. Revisá el último mensaje del bot." };
  if (!draft || draft.binding !== binding || (draft.photo && !link.photo_token)
    || ((draft.photo || draft.payment) && !link.verified) || draft.expires <= Date.now()
    || (draft.photo && "menu" in draft.photo ? draft.photo.message !== event.message : event.edited)) return expired;
  const edit = (text: string) => ({ method: "editMessageText", chat_id: event.chat, message_id: event.message,
    text, reply_markup: { inline_keyboard: [] } });
  // The binding lock serializes clicks. Replace the nonce without renewing the original expiry.
  if (event.action === "cancel") {
    drafts.delete(event.nonce);
    return edit(draft.photo ? "Cancelado. No se guardó la foto ni se modificó el pago." :
      draft.payment ? "Cancelado. No se registró el pago." : "Cancelado. No se registró el gasto.");
  }
  if (event.action !== "save") {
    if (!draft.photo || !("menu" in draft.photo)) return expired;
    const menu = advanceMenu(draft.photo.menu, event.action);
    if (!menu) return expired;
    const current = await client.query("SELECT 1 FROM finance_books WHERE user_id=$1 AND revision=$2 FOR SHARE",
      [owner, draft.photo.revision]);
    drafts.delete(event.nonce);
    if (!current.rowCount || draft.expires <= Date.now()) {
      return edit("La lista de pagos ya no está vigente. Revisá los pagos en Salarivo. No se guardó la foto.");
    }
    const nonce = randomBytes(16).toString("base64url");
    drafts.set(nonce, { ...draft, photo: { ...draft.photo, menu } });
    return { method: "editMessageText", chat_id: event.chat, message_id: event.message, ...renderMenu(menu, nonce) };
  }
  if (draft.photo) {
    let proof: Proof;
    if ("menu" in draft.photo) {
      const { file, digest, revision, menu } = draft.photo;
      if (menu.selected === null) return expired;
      const { payments, command } = menu.options[menu.selected]!;
      proof = { file, digest, revision, payments, ...(command && { command }) };
    } else proof = draft.photo;
    drafts.delete(event.nonce);
    schedule({ event, owner, box: link.photo_token, secret, proof, expires: draft.expires, payment: draft.payment });
    return { method: "answerCallbackQuery", callback_query_id: event.queryId,
      text: "Procesando el comprobante. Esperá la confirmación en este mensaje." };
  }
  drafts.delete(event.nonce);
  try {
    const saved = await saveBook(client, owner, draft.command, false);
    if (!saved) return edit("Tus datos cambiaron. No se guardó. Revisá tus movimientos antes de reenviar el mensaje.");
    return edit(draft.payment ? "Pago registrado en Salarivo." : "Gasto guardado en Salarivo.");
  } catch (error) {
    if (error instanceof FinanceError) return edit("No se guardó. Revisá los datos en Salarivo.");
    throw error;
  }
}

export function registerTelegramRoutes(app: FastifyInstance, options: Options) {
  const { ApiError } = options;
  const preHandler = financeOwnerGuard(options);
  const state: State = { drafts: new Map(), pending: new Map(), queue: new TelegramPhotoQueue(), confirmations: new TelegramPhotoQueue() };
  const purge = setInterval(() => {
    for (const [nonce, draft] of state.drafts) if (draft.expires <= Date.now()) state.drafts.delete(nonce);
    for (const [key, item] of state.pending) if (item.expires <= Date.now()) forgetActivation(state, key);
  }, 15_000);
  purge.unref();
  app.addHook("onClose", async () => {
    clearInterval(purge);
    for (const key of state.pending.keys()) forgetActivation(state, key);
    await Promise.all([state.queue.close(), state.confirmations.close()]);
    state.drafts.clear();
  });

  async function status(owner: string) {
    const result = await pool.query(`SELECT username,linked_at,secret_hash,ticket_ai,payment_details,photo_token IS NOT NULL AS photos,
        CASE WHEN NOT phone_required THEN 'unset' WHEN phone_verified_at > now()-interval '30 days'
        THEN 'verified' ELSE 'required' END AS phone FROM finance_telegram WHERE user_id=$1`, [owner]);
    const link = result.rows[0];
    if (!link) return { status: "disconnected" };
    if (!link.linked_at) return { status: "pending", username: link.username };
    const activation = state.pending.get(link.secret_hash.toString("hex"));
    return { status: "connected", username: link.username, photos: link.photos, phone: link.phone, ticketAi: link.ticket_ai,
      paymentDetails: link.payment_details, activationPending: !!activation && activation.expires > Date.now() };
  }

  app.get(path, { preHandler }, async request => ({ data: await status(request.authUser!.id) }));
  app.post(path, { preHandler, bodyLimit: 1024, config: { rateLimit: { max: 12, timeWindow: "1 minute" } } }, async request => {
    const owner = request.authUser!.id;
    const body = request.body;
    if (object(body) && body.action === "disconnect") {
      const removed = await pool.query("DELETE FROM finance_telegram WHERE user_id=$1 RETURNING secret_hash", [owner]);
      const binding = removed.rows[0]?.secret_hash.toString("hex");
      if (binding) revoke(state, binding, true);
      return { data: { status: "disconnected" } };
    }
    if (object(body) && (body.action === "ticketAi" || body.action === "paymentDetails") && typeof body.enabled === "boolean") {
      const column = body.action === "ticketAi" ? "ticket_ai" : "payment_details";
      const changed = await pool.query(`UPDATE finance_telegram SET ${column}=$2 WHERE user_id=$1
        AND photo_token IS NOT NULL AND (NOT $2 OR phone_verified_at > now()-interval '30 days') RETURNING secret_hash`,
        [owner, body.enabled]);
      if (!changed.rowCount) throw new ApiError(409, "PHOTOS_REQUIRED", "Primero verificá tu teléfono y activá las fotos.");
      if (!body.enabled && body.action === "ticketAi") await pool.query("DELETE FROM telegram_ticket_ocr WHERE user_id=$1", [owner]);
      if (!body.enabled && body.action === "paymentDetails") {
        const binding = changed.rows[0].secret_hash.toString("hex");
        for (const [key, draft] of state.drafts) {
          if (draft.binding === binding && draft.photo && "menu" in draft.photo) state.drafts.delete(key);
        }
      }
      return { data: await status(owner) };
    }
    if (object(body) && body.action === "disablePhotos") {
      const row = await pool.query("UPDATE finance_telegram SET photo_token=NULL, ticket_ai=false, payment_details=false WHERE user_id=$1 RETURNING secret_hash", [owner]);
      if (row.rowCount) revoke(state, row.rows[0].secret_hash.toString("hex"), false);
      await pool.query("DELETE FROM telegram_ticket_ocr WHERE user_id=$1", [owner]);
      return { data: await status(owner) };
    }
    if (object(body) && body.action === "photos" && typeof body.token === "string") {
      const bot = await validateBot(body.token, options);
      if (!bot.active) throw new ApiError(409, "BOT_CHANGED", "Usá el token del bot que vinculaste a esta cuenta.");
      const row = await pool.query(`UPDATE finance_telegram SET phone_required=true, verify_until=NULL
        WHERE user_id=$1 AND bot_id=$2 AND linked_at IS NOT NULL AND photo_token IS NULL RETURNING secret_hash`,
        [owner, bot.botId]);
      if (!row.rowCount) throw new ApiError(409, "BOT_CHANGED", "Revisá el bot y la conexión en Salarivo.");
      const binding = row.rows[0].secret_hash.toString("hex");
      forgetActivation(state, binding);
      state.pending.set(binding, { token: Buffer.from(body.token), expires: Date.now() + ttl });
      return { data: await status(owner) };
    }
    if (object(body) && body.action === "renew") {
      const code = randomBytes(24).toString("base64url");
      const pending = await pool.query(`UPDATE finance_telegram SET pair_hash=$2, expires_at=now()+interval '10 minutes'
        WHERE user_id=$1 AND chat_hash IS NULL RETURNING username`, [owner, hash(code)]);
      if (!pending.rowCount) throw new ApiError(409, "PAIRING_CHANGED", "Actualizá el estado de la vinculación.");
      return { data: invitation(pending.rows[0].username, code) };
    }
    if (!object(body) || body.action !== "connect" || typeof body.token !== "string"
      || !botToken.test(body.token)) {
      throw new ApiError(400, "INVALID_TOKEN", "Revisá el token de BotFather.");
    }
    return { data: await provision(body.token, owner, options) };
  });

  app.post(telegramWebhook, { bodyLimit: 32 * 1024, onRequest: verifyHeader }, async request => {
    const secret = request.headers[secretHeader] as string;
    let job: PhotoWork | undefined;
    const reply = await withTransaction(client => receive(client, secret, request.body, state, ApiError, work => { job = work; }));
    // Schedule only after commit. No download, decoding or OCR in the webhook.
    if (job) {
      const task = job;
      const queue = "proof" in task ? state.confirmations : state.queue;
      const accepted = queue.schedule(hash(secret).toString("hex"), async () => {
        try { await processPhoto(task, options, state, app.log); }
        catch { app.log.warn({ errorCode: "TELEGRAM_PHOTO_FAILED" }, "telegram photo failed"); }
      });
      if (!accepted && "proof" in task) return { method: "editMessageText", chat_id: task.event.chat,
        message_id: task.event.message, text: "Hay otra carga en proceso. No se guardó esta operación. Volvé a enviar la foto en un minuto.",
        reply_markup: { inline_keyboard: [] } };
      if (!accepted) return say(job.event.chat, "Todavía hay fotos en proceso. Probá de nuevo en un minuto.");
    }
    return reply;
  });

  async function verifyHeader(request: FastifyRequest) {
    const secret = request.headers[secretHeader];
    if (request.url !== telegramWebhook || request.headers.cookie !== undefined || request.headers.origin !== undefined
      || typeof secret !== "string" || !/^[a-zA-Z0-9_-]{43}$/.test(secret)) {
      throw new ApiError(401, "INVALID_WEBHOOK", "Conexión no autorizada.");
    }
  }
}
