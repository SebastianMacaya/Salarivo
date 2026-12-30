import assert from "node:assert/strict";
import { randomUUID } from "node:crypto";
import test from "node:test";
import { financeSummary, type FinanceData } from "@salarivo/finance";
import type { LightMyRequestResponse } from "fastify";
import { Pool } from "pg";

const origin = "https://finanzas.example.test";
const bookUrl = "/api/v1/finance";
const connectionUrl = bookUrl + "/telegram";
const webhookUrl = connectionUrl + "/webhook";
const bot = { id: 832001234, is_bot: true, first_name: "Prueba", username: "finanzas_test_bot" };
const chatId = 5300123456;
const stranger = chatId + 1;

// No network traffic. Accept only requests for the synthetic bot and never print request URLs.
function fakeTelegram() {
  const token = bot.id + ":test" + randomUUID().replaceAll("-", "").slice(0, 31);
  const calls: string[] = [];
  let secret = "", url = "";
  const telegramFetch: typeof fetch = async (input, init) => {
    const request = new Request(input, init);
    const method = new URL(request.url).pathname.split("/").at(-1)!;
    assert.ok(request.url === "https://api.telegram.org/bot" + token + "/" + method);
    assert.equal(request.method, "POST");
    calls.push(method);
    if (method === "getMe") return Response.json({ ok: true, result: bot });
    if (method === "getWebhookInfo") return Response.json({ ok: true, result: { url, pending_update_count: 0 } });
    if (method === "setWebhook") {
      const body = await request.json();
      assert.equal(body.url, origin + webhookUrl);
      assert.ok(typeof body.secret_token === "string" && /^[a-zA-Z0-9_-]{32,256}$/.test(body.secret_token));
      secret = body.secret_token;
      url = body.url;
      return Response.json({ ok: true, result: true });
    }
    throw new Error("Unexpected Telegram method.");
  };
  return { telegramFetch, token, calls, get secret() { return secret; } };
}

function message(update: number, text: string, actor = chatId) {
  return { update_id: update, message: {
    message_id: update, date: Math.floor(Date.now() / 1000), text,
    from: { id: actor, is_bot: false, first_name: "QA" }, chat: { id: actor, type: "private" },
  } };
}

function callback(update: number, data: string, actor = chatId) {
  return { update_id: update, callback_query: {
    id: String(update), data, chat_instance: "test", from: { id: actor, is_bot: false, first_name: "QA" },
    message: { message_id: update + 100, date: Math.floor(Date.now() / 1000), from: bot,
      chat: { id: actor, type: "private" } },
  } };
}

function buttons(response: LightMyRequestResponse) {
  assert.equal(response.statusCode, 200);
  const preview = response.json();
  assert.equal(preview.method, "sendMessage");
  assert.equal(String(preview.chat_id), String(chatId));
  const [save, cancel] = preview.reply_markup.inline_keyboard[0];
  assert.match(save.text, /guardar/i);
  assert.match(cancel.text, /cancelar/i);
  for (const button of [save, cancel]) {
    assert.ok(typeof button.callback_data === "string" && Buffer.byteLength(button.callback_data) <= 64);
  }
  assert.ok(save.callback_data !== cancel.callback_data);
  return { save: String(save.callback_data), cancel: String(cancel.callback_data) };
}

test("only the paired private chat can confirm a Telegram expense once", { timeout: 60_000 }, async t => {
  t.mock.method(globalThis, "fetch", async () => { throw new Error("Network disabled in Telegram tests."); });
  const databaseUrl = process.env.DATABASE_URL!;
  const schema = "telegram_test_" + randomUUID().replaceAll("-", "");
  const admin = new Pool({ connectionString: databaseUrl });
  let app: Awaited<ReturnType<typeof import("../../src/app.ts")["buildApp"]>> | undefined;
  let db: Pool | undefined;
  try {
    await admin.query(`CREATE SCHEMA "${schema}"`);
    const isolated = new URL(databaseUrl);
    isolated.searchParams.set("options", "-csearch_path=" + schema);
    process.env.DATABASE_URL = isolated.href;
    const { pool, migrate } = await import("@salarivo/database");
    db = pool;
    await migrate();
    const [{ buildApp }, { loadConfig }, security] = await Promise.all([
      import("../../src/app.ts"), import("../../src/config.ts"), import("../../src/security.ts"),
    ]);
    const telegram = fakeTelegram();
    const config = loadConfig({ ...process.env, APP_ENV: "test", LOG_LEVEL: "silent", PUBLIC_ORIGIN: origin });
    const server = app = await buildApp(config, { provisionStorage: false, telegramFetch: telegram.telegramFetch });
    await server.ready();

    async function user() {
      const id = randomUUID(), token = security.opaqueToken();
      await pool.query("INSERT INTO users(id,email) VALUES ($1,$2)", [id, id + "@example.test"]);
      await pool.query("INSERT INTO auth_accounts(id,user_id,provider,provider_account_id) VALUES($1,$2,'GOOGLE',$3)", [randomUUID(), id, id]);
      await pool.query(`INSERT INTO legal_acknowledgements(user_id,document_version_id)
        SELECT $1,id FROM (SELECT DISTINCT ON(document_type) id FROM legal_document_versions
          WHERE effective_at<=now() AND published_at<=now() ORDER BY document_type,effective_at DESC,published_at DESC) versions`, [id]);
      await pool.query(`INSERT INTO sessions(id,user_id,token_hash,expires_at,step_up_expires_at)
        VALUES ($1,$2,$3,now()+interval '1 hour',now()+interval '10 minutes')`, [randomUUID(), id, security.tokenHash(token)]);
      const headers = { origin, cookie: security.sessionCookieName("test") + "=" + token, "x-finance-owner": id };
      async function get(url: string) {
        const response = await server.inject({ method: "GET", url, headers });
        assert.equal(response.statusCode, 200);
        assert.equal(response.headers["cache-control"], "no-store");
        return response.json().data;
      }
      return {
        id, headers, book: (): Promise<FinanceData> => get(bookUrl), status: () => get(connectionUrl),
        post: (payload: object) => server.inject({ method: "POST", url: connectionUrl, payload, headers }),
      };
    }
    const owner = await user(), other = await user();
    const connect = { action: "connect", token: telegram.token };
    const webhook = (payload: object, secret = telegram.secret) => server.inject({
      method: "POST", url: webhookUrl, payload, headers: secret ? { "X-Telegram-Bot-Api-Secret-Token": secret } : {},
    });
    async function ignored(payload: object) {
      const response = await webhook(payload);
      assert.equal(response.statusCode, 200);
      assert.deepEqual(response.json(), {});
    }
    const status = async () => (await owner.status()).status;
    assert.equal((await server.inject({ method: "GET", url: connectionUrl })).statusCode, 401);
    assert.equal((await server.inject({ method: "POST", url: connectionUrl, payload: connect,
      headers: { ...owner.headers, "x-finance-owner": other.id } })).statusCode, 409);
    assert.equal((await server.inject({ method: "POST", url: connectionUrl, payload: connect,
      headers: { ...owner.headers, origin: "https://otro.example.test" } })).statusCode, 403);
    assert.equal((await owner.post({ action: "connect", token: "invalid" })).statusCode, 400);
    assert.equal(telegram.calls.length, 0);
    assert.equal(await status(), "disconnected");
    const accountId = randomUUID(), categoryId = randomUUID();
    const seed = await server.inject({ method: "POST", url: bookUrl, headers: owner.headers,
      payload: { requestId: randomUUID(), revision: 0, changes: {
        accounts: [{ id: accountId, label: "Billetera QA", type: "wallet", institutionId: "mercado-pago", currency: "ARS" }],
        balances: [{ id: randomUUID(), accountId, amount: "1000.00", at: new Date(Date.now() - 86_400_000).toISOString() }],
        categories: [{ id: categoryId, label: "Comida" }],
        rules: [{ id: randomUUID(), pattern: "merienda", categoryId }],
      } } });
    assert.equal(seed.statusCode, 200);

    async function pairing(payload: object) {
      const response = await owner.post(payload);
      assert.equal(response.statusCode, 200);
      const { data } = response.json();
      assert.equal(data.status, "pending");
      assert.ok(!response.body.includes(telegram.token) && !response.body.includes(telegram.secret));
      const link = new URL(data.link);
      assert.equal(link.origin, "https://t.me");
      assert.equal(link.pathname, "/" + bot.username);
      const start = link.searchParams.get("start");
      assert.equal(data.username, bot.username);
      assert.ok(start && /^[a-zA-Z0-9_-]{32}$/.test(start));
      return "/start " + start;
    }
    const old = await pairing(connect);
    for (const method of ["getMe", "getWebhookInfo", "setWebhook"]) assert.ok(telegram.calls.includes(method));
    const metadata = await pool.query(`SELECT expires_at > now() AND expires_at <= now() + interval '10 minutes' AS valid,
      pair_hash IS NOT NULL AS pending, chat_hash IS NULL AS unlinked FROM finance_telegram WHERE user_id=$1`, [owner.id]);
    assert.deepEqual(metadata.rows, [{ valid: true, pending: true, unlinked: true }]);
    assert.deepEqual(await owner.status(), { status: "pending", username: bot.username });
    assert.equal((await other.post(connect)).statusCode, 409);
    assert.equal(telegram.calls.filter(method => method === "setWebhook").length, 1);
    const initialCalls = [...telegram.calls];
    assert.equal((await other.status()).status, "disconnected");
    const second = await pairing({ action: "renew" });
    assert.ok(old !== second);
    await webhook(message(1, old));
    assert.equal(await status(), "pending");
    await pool.query("UPDATE finance_telegram SET expires_at=now()-interval '1 second' WHERE user_id=$1", [owner.id]);
    await webhook(message(2, second));
    assert.notEqual(await status(), "connected");
    const start = await pairing({ action: "renew" });
    assert.ok(start !== second);
    for (const secret of ["", "x".repeat(43)]) {
      const rejected = await webhook(message(3, start), secret);
      assert.equal(rejected.statusCode, 401);
    }
    const browser = await server.inject({ method: "POST", url: webhookUrl, payload: message(3, start),
      headers: { ...owner.headers, "X-Telegram-Bot-Api-Secret-Token": telegram.secret } });
    assert.equal(browser.statusCode, 401);
    const group = message(3, start);
    group.message.chat.type = "group";
    await ignored(group);
    const mismatch = message(4, start);
    mismatch.message.from.id = stranger;
    await ignored(mismatch);
    assert.equal(await status(), "pending");
    assert.equal((await webhook(message(5, start))).statusCode, 200);
    assert.equal(await status(), "connected");
    await webhook(message(6, start, stranger));
    const privateText = "97,41 merienda MP";
    await ignored(message(7, privateText, stranger));
    assert.equal((await owner.book()).revision, 1);

    const cancelled = buttons(await webhook(message(8, privateText)));
    await webhook(callback(9, cancelled.cancel));
    assert.equal((await webhook(callback(10, cancelled.save))).json().method, "answerCallbackQuery");
    assert.equal((await owner.book()).revision, 1);
    const draft = message(11, privateText);
    const confirm = buttons(await webhook(draft));
    await ignored(draft);
    await ignored(callback(12, confirm.save, stranger));
    assert.equal((await owner.book()).revision, 1);
    const save = callback(13, confirm.save);
    const results = await Promise.all([webhook(save), webhook(save)]);
    for (const response of results) assert.equal(response.statusCode, 200);
    assert.equal(results.filter(r => r.json().method === "editMessageText").length, 1);
    assert.equal(results.filter(r => r.json().method === "answerCallbackQuery").length, 1);
    assert.equal((await webhook(callback(14, confirm.save))).json().method, "answerCallbackQuery");
    const book = await owner.book();
    assert.equal(book.revision, 2);
    assert.equal(book.movements.length, 1);
    assert.equal(book.payments.length, 1);
    const [movement] = book.movements, [payment] = book.payments;
    assert.ok(movement && payment);
    assert.equal(movement.kind, "expense");
    assert.equal(movement.label, "merienda");
    assert.equal(movement.amount, "97.41");
    assert.equal(movement.currency, "ARS");
    assert.equal(movement.categoryId, categoryId);
    assert.equal(payment.movementId, movement.id);
    assert.equal(payment.accountId, accountId);
    assert.equal(payment.amount, movement.amount);
    assert.equal(financeSummary(book, movement.period).ARS.available, "902.59");
    assert.equal((await other.book()).revision, 0);
    const exportStart = await server.inject({ method: "POST", url: "/api/v1/privacy/exports", headers: owner.headers, payload: {} });
    assert.equal(exportStart.statusCode, 201);
    const exported = await server.inject({ method: "GET", url: exportStart.json().data.downloadUrl, headers: owner.headers });
    assert.equal(exported.statusCode, 200);
    const profile = exported.json().account.telegram;
    assert.deepEqual(Object.keys(profile).sort(), ["createdAt", "linkedAt", "username"]);
    assert.equal(profile.username, bot.username);
    assert.ok(profile.linkedAt);
    const stored = JSON.stringify(book) + exported.body
      + JSON.stringify((await pool.query("SELECT * FROM finance_telegram WHERE user_id=$1", [owner.id])).rows)
      + JSON.stringify((await pool.query("SELECT metadata_no_sensitive FROM audit_events")).rows);
    for (const sensitive of [telegram.token, telegram.secret, start.slice(7), confirm.save, String(chatId), privateText]) {
      assert.ok(!stored.includes(sensitive));
    }
    // Another browser edits this book between the preview and the button press.
    const stale = buttons(await webhook(message(15, privateText)));
    const edit = await server.inject({ method: "POST", url: bookUrl, headers: owner.headers,
      payload: { requestId: randomUUID(), revision: book.revision,
        changes: { categories: [{ id: categoryId, label: "Nueva categoría" }] } } });
    assert.equal(edit.statusCode, 200);
    assert.equal((await webhook(callback(16, stale.save))).statusCode, 200);
    assert.equal((await owner.book()).revision, 3);
    const suspended = buttons(await webhook(message(17, privateText)));
    await pool.query("UPDATE users SET status = 'SUSPENDED' WHERE id = $1", [owner.id]);
    await ignored(callback(18, suspended.save));
    await ignored(message(19, privateText));
    await pool.query("UPDATE users SET status = 'ACTIVE' WHERE id = $1", [owner.id]);
    assert.equal((await owner.book()).revision, 3);
    const last = buttons(await webhook(message(20, privateText)));
    const stopped = await owner.post({ action: "disconnect" });
    assert.equal(stopped.statusCode, 200);
    assert.equal(await status(), "disconnected");
    assert.equal((await pool.query("SELECT 1 FROM finance_telegram WHERE user_id=$1", [owner.id])).rowCount, 0);
    await webhook(callback(21, last.save));
    await webhook(message(22, start));
    assert.equal(await status(), "disconnected");
    const final = await owner.book();
    assert.equal(final.revision, 3);
    assert.deepEqual(final.movements, book.movements);
    assert.deepEqual(final.payments, book.payments);
    assert.deepEqual(telegram.calls, initialCalls);
  } finally {
    await app?.close();
    await db?.end();
    process.env.DATABASE_URL = databaseUrl;
    assert.match(schema, /^telegram_test_[a-f0-9]{32}$/);
    await admin.query(`DROP SCHEMA IF EXISTS "${schema}" CASCADE`);
    await admin.end();
  }
});
