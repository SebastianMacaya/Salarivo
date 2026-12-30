import assert from "node:assert/strict";
import { randomUUID } from "node:crypto";
import test from "node:test";
import { addMonths, buenosAiresDate, financeSummary, financialPeriod, type FinanceData } from "@salarivo/finance";
import type { LightMyRequestResponse } from "fastify";
import { Pool } from "pg";
import { parseReceiptTotal } from "../../src/telegram-receipt.ts";

const origin = "https://finanzas.example.test";
const bookUrl = "/api/v1/finance";
const connectionUrl = bookUrl + "/telegram";
const webhookUrl = connectionUrl + "/webhook";
const bot = { id: 832001234, is_bot: true, first_name: "Prueba", username: "finanzas_test_bot" };
const chatId = 5300123456;
const stranger = chatId + 1;
const phone = "+5491100000000";
// A synthetic grayscale frame header. Image decoding is replaced by the injected reader.
const fixture = Buffer.from([0xff, 0xd8, 0xff, 0xc0, 0, 11, 8, 3, 0x84, 3, 0x20, 1, 1, 0x11, 0, 0xff, 0xd9]);
const syntheticPdf = "%PDF-1.4\nsynthetic confirmation\n%%EOF";
const file = { file_id: "synthetic_photo_001", file_unique_id: "qa_unique_001", width: 800, height: 900, file_size: fixture.length };
const filePath = "photos/file_123.jpg";
type Outgoing = {
  chat_id: number | string; text: string;
  reply_markup?: { inline_keyboard: { text: string; callback_data: string }[][] };
};

// No external traffic. Accept only requests for the synthetic bot and never print request URLs.
function fakeTelegram() {
  const token = bot.id + ":test" + randomUUID().replaceAll("-", "").slice(0, 31);
  const calls: string[] = [];
  const sent: Outgoing[] = [];
  const edits: (Outgoing & { message_id: number })[] = [];
  const reader = { reads: 0, gate: Promise.resolve(), fail: false, amount: "23.48", ocr: "", altered: false, conversions: 0, proofGate: Promise.resolve() };
  async function telegramReceipt(bytes: Buffer, _fallback?: unknown, identify = false) {
    assert.deepEqual(bytes, fixture);
    reader.reads++;
    await reader.gate;
    if (reader.fail) throw new Error("synthetic-ocr-error");
    if (reader.ocr) return parseReceiptTotal(reader.ocr, identify);
    return { amount: reader.amount, currency: "ARS" as const };
  }
  async function telegramProofPdf(bytes: Buffer) {
    reader.conversions++;
    await reader.proofGate;
    assert.deepEqual(bytes, fixture);
    return Buffer.from(syntheticPdf);
  }
  let secret = "", url = "";
  const telegramFetch: typeof fetch = async (input, init) => {
    const request = new Request(input, init);
    if (request.url === "https://api.telegram.org/file/bot" + token + "/" + filePath) {
      assert.equal(request.method, "GET");
      calls.push("download");
      const bytes = Buffer.from(fixture);
      if (reader.altered) bytes[8] = 0x85; // Same length and file ID, different image.
      return new Response(bytes, { headers: { "Content-Type": "image/jpeg", "Content-Length": String(fixture.length) } });
    }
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
    if (method === "getFile") {
      assert.equal((await request.json()).file_id, file.file_id);
      return Response.json({ ok: true, result: { ...file, file_path: filePath } });
    }
    if (method === "sendMessage") {
      const body = await request.json();
      assert.equal(String(body.chat_id), String(chatId));
      sent.push(body);
      return Response.json({ ok: true, result: { message_id: 100 + sent.length, chat: { id: chatId, type: "private" } } });
    }
    if (method === "editMessageText") {
      const body = await request.json();
      assert.equal(String(body.chat_id), String(chatId));
      edits.push(body);
      return Response.json({ ok: true, result: true });
    }
    throw new Error("Unexpected Telegram method.");
  };
  return { telegramFetch, telegramReceipt, telegramProofPdf, reader, sent, edits, token, calls, get secret() { return secret; } };
}

function message(update: number, text: string, actor = chatId) {
  return { update_id: update, message: {
    message_id: update, date: Math.floor(Date.now() / 1000), text,
    from: { id: actor, is_bot: false, first_name: "QA" }, chat: { id: actor, type: "private" },
  } };
}

function callback(update: number, data: string, actor = chatId, messageId = update + 100, edited = false) {
  const date = Math.floor(Date.now() / 1000);
  return { update_id: update, callback_query: {
    id: String(update), data, chat_instance: "test", from: { id: actor, is_bot: false, first_name: "QA" },
    message: { message_id: messageId, date, ...(edited && { edit_date: date }), from: bot,
      chat: { id: actor, type: "private" } },
  } };
}

function contact(update: number, userId: number, actor = chatId) {
  const event = message(update, "", actor);
  return { ...event, message: { ...event.message, text: undefined,
    contact: { user_id: userId, first_name: "QA", phone_number: phone } } };
}

function photo(update: number, actor = chatId) {
  const event = message(update, "", actor);
  return { ...event, message: { ...event.message, text: undefined, photo: [file], caption: "merienda MP" } };
}

function buttons(response: LightMyRequestResponse) {
  assert.equal(response.statusCode, 200);
  const preview = response.json();
  assert.equal(preview.method, "sendMessage");
  return confirmation(preview);
}

function confirmation(preview: Outgoing, saveLabel = /guardar/i) {
  assert.equal(String(preview.chat_id), String(chatId));
  const [save, cancel] = preview.reply_markup?.inline_keyboard[0] ?? [];
  assert.ok(save && cancel);
  assert.match(save.text, saveLabel);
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
  let cleanProofs: (() => Promise<void>) | undefined;
  try {
    await admin.query(`CREATE SCHEMA "${schema}"`);
    const isolated = new URL(databaseUrl);
    isolated.searchParams.set("options", "-csearch_path=" + schema);
    process.env.DATABASE_URL = isolated.href;
    const { pool, migrate } = await import("@salarivo/database");
    db = pool;
    await migrate();
    const [{ buildApp }, { loadConfig }, security, { createStorage }] = await Promise.all([
      import("../../src/app.ts"), import("../../src/config.ts"), import("../../src/security.ts"), import("../../src/storage.ts"),
    ]);
    const telegram = fakeTelegram();
    const config = loadConfig({ ...process.env, APP_ENV: "test", LOG_LEVEL: "silent", PUBLIC_ORIGIN: origin });
    assert.ok(["minio", "localhost", "127.0.0.1"].includes(new URL(config.storageInternalEndpoint).hostname));
    const storage = createStorage(config);
    const server = app = await buildApp(config, { provisionStorage: true, storage,
      telegramFetch: telegram.telegramFetch, telegramReceipt: telegram.telegramReceipt, telegramProofPdf: telegram.telegramProofPdf });
    await server.ready();

    async function user(remoteAddress: string) {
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
        const response = await server.inject({ method: "GET", url, headers, remoteAddress });
        assert.equal(response.statusCode, 200);
        assert.equal(response.headers["cache-control"], "no-store");
        return response.json().data;
      }
      return {
        id, headers, book: (): Promise<FinanceData> => get(bookUrl), status: () => get(connectionUrl),
        post: (payload: object) => server.inject({ method: "POST", url: connectionUrl, payload, headers, remoteAddress }),
      };
    }
    const owner = await user("192.0.2.1"), other = await user("192.0.2.2");
    cleanProofs = async () => {
      const files = await pool.query("SELECT object_key, incoming_key FROM finance_attachments WHERE user_id=$1 AND current_schema()=$2",
        [owner.id, schema]);
      for (const row of files.rows) {
        await storage.deleteObject(row.object_key);
        await storage.deleteObject(row.incoming_key);
      }
    };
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
    assert.equal((await other.post({ action: "connect", token: "invalid" })).statusCode, 400);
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

    async function pairing(payload: object, post = owner.post) {
      const response = await post(payload);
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
    async function privacyExport() {
      const start = await server.inject({ method: "POST", url: "/api/v1/privacy/exports", headers: owner.headers, payload: {} });
      assert.equal(start.statusCode, 201);
      const response = await server.inject({ method: "GET", url: start.json().data.downloadUrl, headers: owner.headers });
      assert.equal(response.statusCode, 200);
      return response;
    }
    const exported = await privacyExport();
    const profile = exported.json().account.telegram;
    assert.deepEqual(Object.keys(profile).sort(), ["createdAt", "linkedAt", "paymentDetails", "phoneRequired", "phoneVerifiedAt", "photos", "ticketAi", "username"]);
    assert.equal(profile.paymentDetails, false);
    assert.equal(profile.photos, false);
    assert.equal(profile.ticketAi, false);
    assert.equal(profile.phoneRequired, false);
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

    await t.test("photos require the paired contact and confirmation, even after a successful download", async t => {
      const code = await pairing(connect);
      assert.equal((await webhook(message(23, code))).statusCode, 200);
      const connected = { status: "connected", username: bot.username, photos: false, activationPending: false,
        ticketAi: false, paymentDetails: false };
      assert.deepEqual(await owner.status(), { ...connected, phone: "unset" });
      let update = 24;
      const unverified = (await webhook(message(update++, "Ya pagué la luz con MP"))).json();
      assert.match(unverified.text, /verificar/i);
      assert.equal(unverified.reply_markup, undefined);
      assert.equal((await owner.post({ action: "ticketAi", enabled: true })).statusCode, 409);
      const activation = await owner.post({ action: "photos", token: telegram.token });
      assert.equal(activation.statusCode, 200);
      const pending = { ...connected, phone: "required", activationPending: true };
      assert.deepEqual(activation.json().data, pending);
      assert.deepEqual(await owner.status(), pending);
      const credential = async () => (await pool.query(
        "SELECT photo_token,phone_hash,phone_verified_at FROM finance_telegram WHERE user_id=$1", [owner.id])).rows[0];
      assert.deepEqual(await credential(), { photo_token: null, phone_hash: null, phone_verified_at: null });
      const request = await webhook(message(update++, "/verificar"));
      assert.equal(request.statusCode, 200);
      assert.ok(request.json().reply_markup.keyboard.flat().some((b: { request_contact?: boolean }) => b.request_contact));
      await ignored(contact(update++, stranger, stranger));
      await webhook(contact(update++, stranger));
      assert.deepEqual(await owner.status(), pending);
      assert.equal((await credential()).photo_token, null);
      const verified = await webhook(contact(update++, chatId));
      assert.equal(verified.statusCode, 200);
      assert.ok(!verified.body.includes(phone));
      assert.deepEqual(await owner.status(), { ...connected, photos: true, phone: "verified" });
      const protectedRow = await credential();
      assert.ok(protectedRow.phone_verified_at);
      assert.ok(Buffer.isBuffer(protectedRow.phone_hash) && !protectedRow.phone_hash.includes(phone.slice(1)));
      assert.ok(Buffer.isBuffer(protectedRow.photo_token) && !protectedRow.photo_token.includes(telegram.token));
      await ignored(photo(update++, stranger));
      assert.equal(telegram.calls.includes("getFile"), false);

      async function outgoing(index: number) {
        return t.waitFor(() => {
          const sent = telegram.sent[index];
          assert.ok(sent, "Expected a private message from the photo processor.");
          return sent;
        }, { timeout: 5000 });
      }
      async function confirmPhoto(save: string, success = true, editedMessageId?: number) {
        const index = telegram.edits.length;
        const downloads = telegram.calls.filter(m => m === "download").length;
        const action = callback(update++, save, chatId, editedMessageId, editedMessageId !== undefined);
        // Block conversion until both webhook deliveries acknowledge the button.
        const conversion = Promise.withResolvers<void>();
        telegram.reader.proofGate = conversion.promise;
        let acknowledgements = 0;
        const deliveries = Promise.all([webhook(action), webhook(action)].map(async delivery => {
          const response = await delivery;
          if (response.statusCode === 200 && response.json().method === "answerCallbackQuery") acknowledgements++;
        }));
        try {
          await t.waitFor(() => assert.equal(acknowledgements, 2), { timeout: 5000 });
        } finally {
          conversion.resolve();
          await deliveries;
        }
        const edited = await t.waitFor(() => {
          const edit = telegram.edits[index];
          assert.ok(edit, "Expected completion of the queued proof upload.");
          return edit;
        }, { timeout: 5000 });
        assert.equal(edited.message_id, action.callback_query.message.message_id);
        assert.equal(telegram.edits.length, index + 1);
        assert.equal(telegram.calls.filter(m => m === "download").length, downloads + 1);
        assert.equal(/Comprobante en revisión/i.test(edited.text), success);
        assert.doesNotMatch(edited.text, /incoming|documents\/|synthetic|https?:/);
      }
      const proofCount = async () => (await pool.query("SELECT 1 FROM finance_attachments")).rowCount;
      async function checkProof(movementId: string, paymentId: string) {
        const files = await pool.query(
          `SELECT id, object_key, read_text, kind, status, movement_ids, payment_ids, size_bytes
             FROM finance_attachments WHERE user_id=$1 AND $2=ANY(payment_ids)`, [owner.id, paymentId]);
        assert.equal(files.rowCount, 1);
        const [proof] = files.rows;
        assert.equal(proof.kind, "receipt");
        assert.equal(proof.status, "PENDING");
        assert.equal(proof.read_text, false);
        assert.deepEqual(proof.movement_ids, [movementId]);
        assert.deepEqual(proof.payment_ids, [paymentId]);
        assert.equal(Number(proof.size_bytes), Buffer.byteLength(syntheticPdf));
        assert.ok(await storage.inspectUpload(proof.id, proof.object_key, Number(proof.size_bytes)));
        const list = (user: typeof owner) => server.inject({
          method: "POST", url: bookUrl + "/attachments/list", headers: user.headers, payload: { movementIds: [], paymentIds: [paymentId] },
        });
        const response = await list(owner);
        assert.equal(response.statusCode, 200);
        assert.doesNotMatch(response.body, /incoming|documents\/|synthetic|https?:/);
        const { attachments } = response.json().data;
        assert.equal(attachments.length, 1);
        assert.equal(attachments[0].id, proof.id);
        assert.equal(attachments[0].status, "pending");
        assert.equal((await list(other)).statusCode, 404);
        const pending = await server.inject({ method: "POST", url: bookUrl + "/attachments/" + proof.id + "/download", headers: owner.headers });
        assert.equal(pending.statusCode, 404);
      }
      // Hold OCR open. The webhook must acknowledge delivery before this read can finish.
      const gate = Promise.withResolvers<void>();
      telegram.reader.gate = gate.promise;
      const first = photo(update++);
      let acknowledged = false;
      const delivery = webhook(first).then(response => {
        acknowledged = response.statusCode === 200;
      });
      try {
        await t.waitFor(() => assert.ok(acknowledged && telegram.reader.reads === 1), { timeout: 5000 });
        await ignored(first);
        assert.equal(telegram.sent.length, 0);
        assert.equal((await owner.book()).revision, 3);
      } finally {
        gate.resolve();
        await delivery;
      }
      const cancelledPhoto = confirmation(await outgoing(0));
      assert.equal(telegram.calls.filter(m => m === "download").length, 1);
      await webhook(callback(update++, cancelledPhoto.cancel));
      assert.equal((await webhook(callback(update++, cancelledPhoto.save))).json().method, "answerCallbackQuery");
      assert.equal((await owner.book()).revision, 3);
      assert.equal(await proofCount(), 0);
      assert.equal(telegram.reader.conversions, 0);

      assert.equal((await webhook(photo(update++))).statusCode, 200);
      const preview = await outgoing(1);
      assert.match(preview.text, /23[,.]48/);
      const selection = confirmation(preview);
      await ignored(callback(update++, selection.save, stranger));
      assert.equal((await owner.book()).revision, 3);
      assert.equal(await proofCount(), 0);
      await confirmPhoto(selection.save);
      const after = await owner.book();
      assert.equal(after.revision, 4);
      assert.equal(after.movements.length, 2);
      assert.equal(after.payments.length, 2);
      const expense = after.movements.find(m => m.id !== movement.id);
      assert.ok(expense);
      assert.equal(expense.kind, "expense");
      assert.equal(expense.label, "merienda");
      assert.equal(expense.amount, "23.48");
      assert.equal(expense.categoryId, categoryId);
      const newPayment = after.payments.find(p => p.movementId === expense.id);
      assert.ok(newPayment && newPayment.accountId === accountId);
      await checkProof(expense.id, newPayment.id);
      assert.equal(await proofCount(), 1);
      assert.equal(financeSummary(after, expense.period).ARS.available, "879.11");
      assert.equal((await other.book()).revision, 0);

      telegram.reader.fail = true;
      assert.equal((await webhook(photo(update++))).statusCode, 200);
      const failed = await outgoing(2);
      assert.ok(failed.text && !failed.reply_markup?.inline_keyboard?.length);
      assert.equal(telegram.reader.reads, 3);
      assert.equal((await owner.book()).revision, 4);
      telegram.reader.fail = false;
      assert.equal((await webhook(photo(update++))).statusCode, 200);
      const changedPhoto = confirmation(await outgoing(3));
      telegram.reader.altered = true;
      await confirmPhoto(changedPhoto.save, false);
      telegram.reader.altered = false;
      assert.equal(telegram.reader.conversions, 1);
      assert.equal((await owner.book()).revision, 4);
      assert.equal(await proofCount(), 1);
      assert.equal((await other.post({ action: "ticketAi", enabled: true })).statusCode, 409);
      for (const enabled of [true, false, true]) {
        const changed = await owner.post({ action: "ticketAi", enabled });
        assert.equal(changed.statusCode, 200);
        assert.deepEqual(changed.json().data, { ...connected, phone: "verified", photos: true, ticketAi: enabled });
        assert.equal((await owner.status()).ticketAi, enabled);
        assert.equal((await other.status()).status, "disconnected");
      }
      const secured = await privacyExport();
      const photoProfile = secured.json().account.telegram;
      assert.deepEqual(Object.keys(photoProfile).sort(), Object.keys(profile).sort());
      assert.ok(photoProfile.photos && photoProfile.phoneRequired && photoProfile.phoneVerifiedAt);
      assert.equal(photoProfile.ticketAi, true);
      assert.equal(photoProfile.paymentDetails, false);
      const persisted = JSON.stringify(after) + secured.body
        + JSON.stringify((await pool.query("SELECT metadata_no_sensitive FROM audit_events")).rows)
        + JSON.stringify(telegram.sent) + JSON.stringify(telegram.edits);
      for (const sensitive of [telegram.token, telegram.secret, phone.slice(1), file.file_id, filePath, "synthetic-ocr-error", "synthetic confirmation"]) {
        assert.ok(!persisted.includes(sensitive));
      }

      await t.test("text and photo settle only the owner's pending movements, once per confirmation", async payments => {
        const period = financialPeriod(buenosAiresDate());
        const previous = addMonths(period, -1);
        const due = (label: string, amount: string) => ({
          id: randomUUID(), label, amount, kind: "expense", currency: "ARS", certainty: "confirmed", period,
        });
        const leaseId = randomUUID();
        const light = { ...due("Luz", "123.48"), housing: { leaseId, part: "service", joint: false } };
        const rent = { ...due("Alquiler", "200.00"), housing: { leaseId, part: "rent", joint: true } };
        const fees = { ...due("Expensas", "40.00"), housing: { leaseId, part: "fee", joint: true } };
        const gas = { ...due("Gas", "18.95"), period: previous };
        async function seedBook(user: typeof owner, revision: number, changes: object) {
          const result = await server.inject({ method: "POST", url: bookUrl, headers: user.headers,
            payload: { requestId: randomUUID(), revision, changes } });
          assert.equal(result.statusCode, 200);
          return user.book();
        }
        const isolated = await seedBook(other, 0, { movements: [due("Luz", "998.27")] });
        const seeded = await seedBook(owner, after.revision, {
          leases: [{ id: leaseId, label: "Casa QA", currency: "ARS", currentAmount: rent.amount,
            basePeriod: period, status: "active", estimated: false, index: "manual" }],
          movements: [light, rent, fees, gas, due("Gas", "28.95"), due("Internet", "15.00"), due("Internet", "20.00")],
        });
        async function previewPayment(text: string, amount: RegExp) {
          const response = await webhook(message(update++, text));
          assert.equal(response.statusCode, 200);
          const draft = response.json();
          assert.equal(draft.method, "sendMessage");
          assert.match(draft.text, amount);
          assert.doesNotMatch(draft.text, /998[,.]27|Billetera QA|Casa QA/);
          return confirmation(draft, /registrar pago/i);
        }
        async function rejectPayment(text: string) {
          const response = await webhook(message(update++, text));
          assert.equal(response.statusCode, 200);
          const rejected = response.json();
          assert.equal(rejected.method, "sendMessage");
          assert.equal(rejected.reply_markup, undefined);
        }
        const full = "Ya pagué la luz con MP";
        await ignored(message(update++, full, stranger));
        await rejectPayment("Pagué internet MP");
        await rejectPayment("Pagué 200 de luz MP");
        const cancelled = await previewPayment(full, /123[,.]48/);
        await webhook(callback(update++, cancelled.cancel));
        assert.equal((await webhook(callback(update++, cancelled.save))).json().method, "answerCallbackQuery");
        const stale = await previewPayment(full, /123[,.]48/);
        const partial = await previewPayment("Pagué 100 de luz MP", /100[,.]00/);
        await ignored(callback(update++, partial.save, stranger));
        assert.equal((await owner.book()).revision, seeded.revision);
        assert.equal((await webhook(callback(update++, partial.save))).json().method, "editMessageText");
        assert.equal((await webhook(callback(update++, partial.save))).json().method, "answerCallbackQuery");
        await webhook(callback(update++, stale.save));
        const part = await owner.book();
        assert.equal(part.revision, seeded.revision + 1);
        assert.deepEqual(part.movements, seeded.movements);
        assert.equal(part.payments.length, seeded.payments.length + 1);
        assert.deepEqual(part.payments.filter(p => p.movementId === light.id).map(p => [p.accountId, p.amount]), [[accountId, "100.00"]]);
        assert.equal(financeSummary(part, period).allItems.find(m => m.id === light.id)?.remaining, "23.48");

        assert.equal(await proofCount(), 1);
        const ticket = photo(update++);
        ticket.message.caption = "Pagué luz MP";
        const index = telegram.sent.length;
        assert.equal((await webhook(ticket)).statusCode, 200);
        const read = await outgoing(index);
        assert.match(read.text, /23[,.]48/);
        const receipt = confirmation(read, /registrar pago/i);
        assert.equal((await owner.book()).revision, part.revision);
        await confirmPhoto(receipt.save);
        const settled = await owner.book();
        assert.equal(settled.revision, part.revision + 1);
        assert.equal(financeSummary(settled, period).allItems.find(m => m.id === light.id)?.status, "paid");
        const finalPayment = settled.payments.find(p => p.movementId === light.id && p.amount === "23.48");
        assert.ok(finalPayment);
        await checkProof(light.id, finalPayment.id);
        assert.equal(await proofCount(), 2);
        await rejectPayment(full);
        await rejectPayment("Pagué 123,48 de luz MP");

        // The first installment was registered by text. Its later receipt
        // must not create a third payment or attach to the smaller installment.
        const firstPayment = part.payments.find(p => p.movementId === light.id);
        assert.ok(firstPayment);
        const late = photo(update++);
        late.message.caption = "Comprobante de luz";
        telegram.reader.amount = firstPayment.amount;
        const lateIndex = telegram.sent.length;
        assert.equal((await webhook(late)).statusCode, 200);
        const attachment = confirmation(await outgoing(lateIndex), /adjuntar comprobante/i);
        assert.equal(await proofCount(), 2);
        await confirmPhoto(attachment.save);
        await checkProof(light.id, firstPayment.id);
        assert.equal(await proofCount(), 3);
        assert.deepEqual(await owner.book(), settled);

        const oldBill = await previewPayment("Pagué gas de " + previous.split("-").reverse().join("/") + " MP", /18[,.]95/);
        await webhook(callback(update++, oldBill.save));
        const joint = await previewPayment("Ya pagué el alquiler con MP", /240[,.]00/);
        await webhook(callback(update++, joint.save));
        const paid = await owner.book();
        assert.equal(paid.revision, settled.revision + 2);
        assert.deepEqual(paid.movements, seeded.movements);
        assert.equal(paid.payments.length, seeded.payments.length + 5);
        assert.equal(paid.payments.find(p => p.movementId === gas.id)?.amount, gas.amount);
        const group = paid.payments.filter(p => p.rent);
        assert.equal(group.length, 2);
        assert.ok(group[0]?.groupId && group.every(p => p.groupId === group[0]!.groupId && p.accountId === accountId));
        assert.equal(group.find(p => p.movementId === rent.id)?.amount, rent.amount);
        assert.equal(group.find(p => p.movementId === fees.id)?.amount, fees.amount);
        assert.equal(financeSummary(paid, period).ARS.available, financeSummary(seeded, period).ARS.available);
        assert.equal((await other.book()).revision, isolated.revision);

        await payments.test("a failed final commit rolls back the debit and schedules both keys for cleanup", async () => {
          const { savePaymentProof } = await import("../../src/finance-attachments.ts");
          const payment = { id: randomUUID(), accountId, at: new Date().toISOString(),
            movementId: paid.movements.find(m => m.label === "Internet")!.id, amount: "1.00" };
          const command = { requestId: randomUUID(), revision: paid.revision, changes: { payments: [payment] } };
          const failed = { revision: paid.revision, command, payments: [payment] };
          const options = { config, storage, checkCapacity: async () => {},
            audit: async () => { throw new Error("synthetic audit failure"); } };
          await assert.rejects(savePaymentProof(options, owner.id, failed, Buffer.from(syntheticPdf), async () => true),
            /synthetic audit failure/);
          assert.deepEqual(await owner.book(), paid);
          const scheduled = await pool.query(`SELECT 1 FROM finance_attachments a
            JOIN storage_deletion_tombstones t ON t.canonical_object_key=a.object_key AND t.incoming_object_key=a.incoming_key
            WHERE a.user_id=$1 AND a.status='DELETED' AND $2=ANY(a.payment_ids)`, [owner.id, payment.id]);
          assert.equal(scheduled.rowCount, 1);
          await assert.rejects(savePaymentProof(options, owner.id, { revision: paid.revision, payments: [firstPayment] },
            Buffer.from(syntheticPdf), async () => true), /STALE_PAYMENT/);
        });
      });

      const revisionBeforeExpiry = (await owner.book()).revision;
      const downloads = telegram.calls.filter(m => m === "download").length;
      const disabled = await owner.post({ action: "disablePhotos" });
      assert.equal(disabled.statusCode, 200);
      assert.deepEqual(await owner.status(), { ...connected, phone: "verified" });
      const disabledRow = await credential();
      assert.equal(disabledRow.photo_token, null);
      assert.ok(disabledRow.phone_hash.equals(protectedRow.phone_hash));
      await webhook(photo(update++));
      assert.equal(telegram.calls.filter(m => m === "download").length, downloads);
      // Contact protection must survive disabling photos, including an already open text draft.
      const beforeExpiry = buttons(await webhook(message(update++, privateText)));
      await pool.query("UPDATE finance_telegram SET phone_verified_at=now()-interval '31 days' WHERE user_id=$1", [owner.id]);
      assert.equal((await owner.status()).phone, "required");
      const expired = await webhook(callback(update++, beforeExpiry.save));
      assert.match(expired.json().text, /verificar/i);
      assert.equal((await owner.book()).revision, revisionBeforeExpiry);
      await webhook(message(update++, "/verificar"));
      const changed = contact(update++, chatId);
      changed.message.contact.phone_number = "+5491100000001";
      await webhook(changed);
      assert.equal((await owner.status()).phone, "required");
      assert.ok((await credential()).phone_hash.equals(protectedRow.phone_hash));
      assert.equal((await webhook(message(update++, privateText))).json().reply_markup, undefined);
      await webhook(message(update++, "/verificar"));
      await webhook(contact(update++, chatId));
      assert.deepEqual(await owner.status(), { ...connected, phone: "verified" });
      const restored = buttons(await webhook(message(update++, privateText)));
      await webhook(callback(update++, restored.cancel));
      assert.equal((await owner.book()).revision, revisionBeforeExpiry);
      assert.equal((await owner.post({ action: "disconnect" })).statusCode, 200);
      assert.equal(await credential(), undefined);

      await t.test("a bare photo proposes only the owner's matched payment, even without a default account", async receipts => {
        // Independent setup with its own client quota. Keep both rate limits enabled.
        let client = 2;
        const setup = (payload: object) => server.inject({ method: "POST", url: connectionUrl, payload,
          headers: owner.headers, remoteAddress: "192.0.2." + client });
        const details = (enabled: boolean) => setup({ action: "paymentDetails", enabled });
        async function connectPhotos() {
          client++;
          const code = await pairing(connect, setup);
          await webhook(message(update++, code));
          assert.equal((await details(true)).statusCode, 409);
          assert.equal((await setup({ action: "photos", token: telegram.token })).statusCode, 200);
          await webhook(message(update++, "/verificar"));
          await webhook(contact(update++, chatId));
        }
        await connectPhotos();
        const day = 86_400_000;
        const at = new Date(Date.now() - 44 * day).toISOString();
        const date = buenosAiresDate(at).split("-").reverse().join("/");
        const period = addMonths(financialPeriod(buenosAiresDate(at)), -1);
        async function addPaid(user: typeof owner, source: string, paidAt = at, label = "Detalle privado") {
          const { revision, accounts } = await user.book();
          const movement = { id: randomUUID(), label, merchant: "Eléctrica Austral",
            amount: "255", period, kind: "expense", currency: "ARS", certainty: "confirmed" };
          const payment = { id: randomUUID(), amount: "255.0", at: paidAt, accountId: source, movementId: movement.id };
          const created = await server.inject({ method: "POST", url: bookUrl, headers: user.headers, payload: {
            requestId: randomUUID(), revision, changes: { movements: [movement], payments: [payment],
              ...(!accounts.some(a => a.id === source) && { accounts: [{ id: source, type: "bank", currency: "ARS",
                label: user === owner ? "Banco QA" : "Cuenta privada", last4: "6421", notes: "Datos internos" }] }) },
          } });
          assert.equal(created.statusCode, 200);
          return payment;
        }
        const target = await addPaid(owner, accountId);
        await addPaid(other, randomUUID());
        const before = await owner.book(), otherBefore = await other.book();
        assert.ok(!before.settings[0]?.expenseAccountId);
        const count = await proofCount();
        const document = "Comprobante de pago\n" + date + "\n$ 255\nPara: Eléctrica Austral\nCliente privado";
        let showNames = false;
        function checkPrivate(result: Outgoing) {
          const output = JSON.stringify(result);
          assert.doesNotMatch(output, /(?:Detalle|Cliente|Cuenta) privad|Austral|Casa QA|Datos internos|synthetic_photo|documents\/|[a-f\d]{8}(?:-[a-f\d]{4}){3}-[a-f\d]{12}/i);
          if (!showNames) assert.doesNotMatch(output, /Billetera QA|Banco QA|Luz (?:casa|local)/i);
          for (const button of result.reply_markup?.inline_keyboard.flat() ?? []) {
            assert.doesNotMatch(button.text, /6421/);
            assert.doesNotMatch(button.callback_data, /Billetera QA|Banco QA|Luz (?:casa|local)/i);
          }
          assert.doesNotMatch(result.text, /6421/);
        }
        async function readPhoto(ocr: string, caption?: string) {
          telegram.reader.ocr = ocr;
          const event = photo(update++);
          const index = telegram.sent.length;
          const response = await webhook({ ...event, message: { ...event.message, caption } });
          assert.match(response.json().text, /leyendo/);
          const result = await outgoing(index);
          checkPrivate(result);
          return result;
        }
        function buttonsFor(page: Outgoing, action: string) {
          const buttons = page.reply_markup?.inline_keyboard.flat() ?? [];
          for (const button of buttons) assert.ok(Buffer.byteLength(button.callback_data) <= 64);
          return buttons.filter(button => button.callback_data.startsWith(action + ":")).map(b => b.callback_data);
        }
        const cycle = (month: string) => month.split("-").reverse().join("/");
        function chooseMonth(page: Outgoing, period: string, amount: RegExp, source?: RegExp) {
          const option = page.reply_markup?.inline_keyboard.flat().find(b =>
            b.callback_data.startsWith("pick:") && b.text.includes(cycle(period)));
          assert.ok(option);
          assert.match(option.text, amount);
          if (source) assert.match(option.text, source);
          return option.callback_data;
        }
        const messageId = () => 100 + telegram.sent.length;
        async function press(data: string, edited = true) {
          const response = await webhook(callback(update++, data, chatId, messageId(), edited));
          assert.equal(response.statusCode, 200);
          const page = response.json();
          assert.equal(page.method, "editMessageText");
          assert.equal(page.message_id, messageId());
          checkPrivate(page);
          return page as Outgoing;
        }
        async function change(changes: object) {
          const { revision } = await owner.book();
          const result = await server.inject({ method: "POST", url: bookUrl, headers: owner.headers,
            payload: { requestId: randomUUID(), revision, changes } });
          assert.equal(result.statusCode, 200);
        }
        const suggestion = await readPhoto(document);
        assert.match(suggestion.text, /Pago sugerido · Luz/);
        assert.match(suggestion.text, /ARS 255,00/);
        assert.ok(suggestion.text.includes(date) && suggestion.text.includes(period.split("-").reverse().join("/")));
        const cancelled = confirmation(suggestion, /adjuntar comprobante/i);
        await webhook(callback(update++, cancelled.cancel));
        await webhook(callback(update++, cancelled.save));
        assert.equal(await proofCount(), count);
        const confirmed = confirmation(await readPhoto(document), /adjuntar comprobante/i);
        await ignored(callback(update++, confirmed.save, stranger));
        assert.equal(await proofCount(), count);
        await confirmPhoto(confirmed.save);
        await checkProof(target.movementId, target.id);
        const duplicate = await readPhoto(document);
        assert.match(duplicate.text, /ya tiene un comprobante/);
        assert.equal(duplicate.reply_markup, undefined);
        for (const unclear of [document.replace("Eléctrica Austral", "Otro destino"), document.split("Para:")[0]!]) {
          const result = await readPhoto(unclear);
          assert.match(result.text, /No pude identificar un único pago/);
          assert.equal(result.reply_markup, undefined);
        }
        const joint = await readPhoto("TOTAL $ 240,00\nConcepto: alquiler");
        assert.match(joint.text, /Alquiler conjunto/);
        await webhook(callback(update++, confirmation(joint, /adjuntar comprobante/i).cancel));
        assert.equal(await proofCount(), count! + 1);
        assert.deepEqual(await owner.book(), before);
        assert.deepEqual(await other.book(), otherBefore);
        assert.equal((await setup({ action: "disconnect" })).statusCode, 200);

        await receipts.test("choose a payment for one photo, revisit choices and attach only after confirmation", async () => {
          await connectPhotos();
          // Six candidates. The original already has a receipt and the other book is off limits.
          const candidates = [], bankId = randomUUID();
          for (let hour = 15; hour >= 10; hour--) {
            candidates.push(await addPaid(owner, hour % 2 ? accountId : bankId,
              buenosAiresDate(at) + "T" + hour + ":00:00.000Z", hour % 2 ? "Luz casa" : "Luz local"));
          }
          const book = await owner.book();
          const initial = await proofCount();
          const conversions = telegram.reader.conversions;
          function checkChoice(page: Outgoing, index: number, concept: string, account: string) {
            const choice = page.reply_markup?.inline_keyboard.flat().filter(b => b.callback_data.startsWith("pick:"))[index];
            assert.ok(choice && choice.text.includes(concept) && choice.text.includes(account), "Expected concept and source on the button");
            assert.match(choice.text, /(?:ARS|\$)\s*255(?:,00)?\b/);
          }
          assert.equal((await owner.status()).paymentDetails, false);
          const generic = await readPhoto(document);
          checkChoice(generic, 0, "Luz", "Billetera");
          checkChoice(generic, 1, "Luz", "Banco");
          await press(buttonsFor(generic, "cancel")[0]!, false);
          const enabled = await details(true);
          assert.equal(enabled.statusCode, 200);
          assert.equal(enabled.json().data.paymentDetails, true);
          assert.equal((await owner.status()).paymentDetails, true);
          showNames = true;
          const reads = telegram.reader.reads;
          const menu = await readPhoto(document);
          assert.match(menu.text, /ARS 255,00/);
          checkChoice(menu, 0, "Luz casa", "Billetera QA");
          checkChoice(menu, 1, "Luz local", "Banco QA");
          assert.match(menu.text, /Luz local/);
          assert.match(menu.text, /Banco QA/);
          const choices = buttonsFor(menu, "pick");
          assert.equal(choices.length, 5);
          assert.equal(buttonsFor(menu, "save").length, 0);
          assert.match(menu.text, /Billetera/);
          for (const data of [choices[0]!.replace(/:0$/, ":5"), "save:" + choices[0]!.split(":")[1]]) {
            const forged = await webhook(callback(update++, data, chatId, messageId()));
            assert.equal(forged.json().method, "answerCallbackQuery");
            assert.equal(telegram.reader.conversions, conversions);
          }
          await ignored(callback(update++, choices[0]!, stranger, messageId()));
          const wrongMessage = callback(update++, choices[0]!, chatId, messageId() + 1);
          assert.notEqual((await webhook(wrongMessage)).json().method, "editMessageText");
          const last = await press(buttonsFor(menu, "next")[0]!, false);
          assert.equal(buttonsFor(last, "pick").length, 1);
          checkChoice(last, 0, "Luz local", "Banco QA");
          assert.match(JSON.stringify(last), /07:00/);
          const first = await press(buttonsFor(last, "prev")[0]!);
          const current = buttonsFor(first, "pick");
          assert.notEqual(current[0], choices[0]);
          assert.equal((await webhook(callback(update++, choices[0]!, chatId, messageId()))).json().method, "answerCallbackQuery");
          const preview = await press(current[0]!);
          const old = confirmation(preview, /adjuntar comprobante/i);
          const again = await press(buttonsFor(preview, "back")[0]!);
          checkChoice(again, 1, "Luz local", "Banco QA");
          assert.equal((await webhook(callback(update++, old.save, chatId, messageId(), true))).json().method, "answerCallbackQuery");
          const selected = await press(buttonsFor(again, "pick")[1]!);
          assert.match(selected.text, /11:00/);
          assert.match(selected.text, /Luz local/);
          assert.match(selected.text, /Banco QA/);
          assert.doesNotMatch(selected.text, /Luz casa|Billetera QA/);
          assert.equal(await proofCount(), initial);
          await confirmPhoto(confirmation(selected, /adjuntar comprobante/i).save, true, messageId());
          assert.equal(telegram.reader.reads, reads + 1);
          assert.equal(await proofCount(), initial! + 1);
          await checkProof(candidates[1]!.movementId, candidates[1]!.id);

          const caption = "Comprobante de eléctrica " + period.split("-").reverse().join("/");
          const named = await readPhoto(document, caption);
          checkChoice(named, 0, "Luz casa", "Billetera QA");
          assert.equal(buttonsFor(named, "pick").length, 5);
          assert.equal(buttonsFor(named, "next").length, 0);
          const picked = await press(buttonsFor(named, "pick")[0]!, false);
          const cancelled = confirmation(picked, /adjuntar comprobante/i);
          assert.match((await press(cancelled.cancel)).text, /Cancelado/);
          assert.equal((await webhook(callback(update++, cancelled.save, chatId, messageId(), true))).json().method, "answerCallbackQuery");
          assert.equal(telegram.reader.reads, reads + 2);
          assert.equal(await proofCount(), initial! + 1);
          assert.deepEqual(await owner.book(), book);
          assert.deepEqual(await other.book(), otherBefore);
          const pendingChoice = await readPhoto(document);
          const hide = await details(false);
          assert.equal(hide.statusCode, 200);
          assert.equal(hide.json().data.paymentDetails, false);
          showNames = false;
          const revoked = await webhook(callback(update++, buttonsFor(pendingChoice, "pick")[0]!, chatId, messageId()));
          assert.equal(revoked.json().method, "answerCallbackQuery");
          checkPrivate(revoked.json());
          const stale = await readPhoto(document);
          checkChoice(stale, 0, "Luz", "Billetera");
          await addPaid(owner, accountId);
          const outdated = await press(buttonsFor(stale, "pick")[0]!, false);
          assert.match(outdated.text, /no está vigente/);
          assert.deepEqual(outdated.reply_markup?.inline_keyboard, []);
          assert.equal(await proofCount(), initial! + 1);
          assert.equal((await setup({ action: "disconnect" })).statusCode, 200);
        });

        const dollars = { id: randomUUID(), label: "Dólares", type: "bank", institutionId: "santander", currency: "USD" };
        await receipts.test("a rent transfer uses the unique issuing bank in the right currency instead of the default wallet", async () => {
          await connectPhotos();
          const today = buenosAiresDate();
          const next = addMonths(today.slice(0, 7), 1);
          const bank = { id: randomUUID(), label: "Cuenta privada", type: "bank", institutionId: "santander", currency: "ARS" };
          const rent = { id: randomUUID(), label: "Alquiler", group: "Alquiler", amount: "200.00", period: next,
            kind: "expense", currency: "ARS", certainty: "confirmed" };
          const fees = { ...rent, id: randomUUID(), label: "Expensas", amount: "40.00" };
          await change({
            movements: [rent, fees],
            accounts: [dollars, { ...bank, id: randomUUID(), label: "Anterior", archived: true }],
            settings: [{ id: randomUUID(), mode: "payday", businessDays: 3, holidays: [], workdays: [],
              paydays: [today], carry: false, expenseAccountId: accountId }],
          });
          const transfer = "Santander\nComprobante de Transferencia\nImporte debitado $ 240,00\nConcepto transferencia Alquileres";
          const caption = "Pago alquiler";
          const initial = await proofCount();
          const missing = await readPhoto(transfer, caption);
          assert.match(missing.text, /única cuenta de Santander en ARS/);
          assert.equal(missing.reply_markup, undefined);
          await change({ accounts: [bank] });
          const draft = await readPhoto(transfer, caption);
          assert.ok(draft.text.includes("Alquiler conjunto · " + next.split("-").reverse().join("/")));
          assert.match(draft.text, /ARS 240,00 · Pago total/);
          assert.match(draft.text, /Santander según comprobante/);
          assert.equal(await proofCount(), initial);
          await confirmPhoto(confirmation(draft, /registrar pago/i).save);
          const paid = (await owner.book()).payments.filter(p => p.movementId === rent.id || p.movementId === fees.id);
          assert.equal(paid.length, 2);
          assert.ok(paid[0]?.groupId && paid.every(p => p.rent && p.groupId === paid[0]!.groupId && p.accountId === bank.id));
          assert.equal(await proofCount(), initial! + 1);
          await change({ accounts: [{ ...bank, id: randomUUID(), label: "Secundaria" }] });
          const ambiguous = await readPhoto(transfer, caption);
          assert.match(ambiguous.text, /única cuenta de Santander en ARS/);
          assert.equal(ambiguous.reply_markup, undefined);
          const explicit = await readPhoto(transfer, caption + " con Secundaria");
          assert.match(explicit.text, /ya figura pagado/);
          assert.equal(explicit.reply_markup, undefined);
          assert.equal(await proofCount(), initial! + 1);
          assert.equal((await setup({ action: "disconnect" })).statusCode, 200);
        });

        await receipts.test("a bare rent transfer lets the owner choose one pending month and attaches one proof", async () => {
          await connectPhotos();
          const today = buenosAiresDate(), current = today.slice(0, 7), next = addMonths(current, 1);
          const leaseId = randomUUID();
          function bill(period: string, fees: string) {
            const rent = { id: randomUUID(), label: "Alquiler", amount: "300.00", period, currency: "USD",
              kind: "expense", certainty: "confirmed", housing: { leaseId, part: "rent", joint: true } };
            return [rent, { ...rent, id: randomUUID(), label: "Expensas", amount: fees, housing: { ...rent.housing, part: "fee" } }];
          }
          const target = bill(next, "20.00");
          await change({
            leases: [{ id: leaseId, label: "Casa QA", currency: "USD", currentAmount: "300.00",
              basePeriod: current, status: "active", estimated: false, index: "manual" }],
            movements: [...bill(current, "50.00"), ...target, ...bill(addMonths(next, 1), "5.00")],
          });
          const transfer = "Santander\nComprobante de transferencia\nImporte debitado USD 320,00\n" +
            "Concepto transferencia Alquileres\nFecha de ejecución " + today.split("-").reverse().join("/");
          const initial = await proofCount(), before = await owner.book(), reads = telegram.reader.reads;
          const menu = await readPhoto(transfer);
          assert.equal(buttonsFor(menu, "pick").length, 2);
          assert.equal(buttonsFor(menu, "save").length, 0);
          const partial = await press(chooseMonth(menu, current, /US\$320\b/, /Santander/), false);
          assert.match(partial.text, /Pago parcial.*USD 30,00/);
          const discarded = confirmation(partial, /registrar pago/i);
          const again = await press(buttonsFor(partial, "back")[0]!);
          const selected = await press(chooseMonth(again, next, /US\$320\b/, /Santander/));
          assert.ok(selected.text.includes(cycle(next)));
          assert.match(selected.text, /Pago total/);
          assert.equal((await webhook(callback(update++, discarded.save, chatId, messageId(), true))).json().method, "answerCallbackQuery");
          assert.deepEqual(await owner.book(), before);
          assert.equal(await proofCount(), initial);
          await confirmPhoto(confirmation(selected, /registrar pago/i).save, true, messageId());
          assert.equal(telegram.reader.reads, reads + 1);
          const after = await owner.book();
          assert.equal(after.revision, before.revision + 1);
          assert.equal(after.payments.length, before.payments.length + 2);
          const paid = after.payments.filter(p => target.some(item => item.id === p.movementId));
          assert.equal(paid.length, 2);
          assert.ok(paid[0]?.groupId && paid.every(p => p.rent && p.groupId === paid[0]!.groupId && p.accountId === dollars.id));
          const proof = await pool.query("SELECT payment_ids FROM finance_attachments WHERE user_id=$1 AND $2=ANY(payment_ids)",
            [owner.id, paid[0].id]);
          assert.equal(proof.rowCount, 1);
          assert.deepEqual(proof.rows[0].payment_ids.sort(), paid.map(p => p.id).sort());
          const duplicate = await readPhoto(transfer);
          assert.match(duplicate.text, /ya tiene un comprobante/);
          assert.equal(duplicate.reply_markup, undefined);
          const only = await readPhoto(transfer.replace("320,00", "310,00"));
          assert.ok(only.text.includes(cycle(current)));
          await webhook(callback(update++, confirmation(only, /registrar pago/i).cancel));
          assert.deepEqual(await owner.book(), after);
          assert.equal(await proofCount(), initial! + 1);
          assert.equal((await setup({ action: "disconnect" })).statusCode, 200);
        });

        await receipts.test("a bare service receipt selects a standalone bill by provider and month before saving", async () => {
          await connectPhotos();
          assert.equal((await owner.status()).paymentDetails, false);
          const leaseId = randomUUID(), current = buenosAiresDate().slice(0, 7), next = addMonths(current, 1);
          const service = (label: string, period: string, provider?: string, joint = false) => ({
            id: randomUUID(), label, period, kind: "expense", currency: "ARS", amount: "105.00", certainty: "confirmed",
            housing: { leaseId, part: "service", joint, provider },
          });
          const target = service("Luz departamento", next);
          // All amounts are identical. The third electricity bill is settled together with rent.
          await change({
            leases: [{ id: leaseId, label: "Casa QA", currency: "ARS", currentAmount: "350.00",
              basePeriod: current, status: "active", estimated: false, index: "manual" }],
            movements: [service("Luz", current), target, service("Luz", addMonths(next, 1), "EDERSA", true),
              service("Gas", current), service("Detalle privado", next, "Fibra Austral")],
          });
          const before = await owner.book(), initial = await proofCount();
          assert.equal(before.settings[0]?.expenseAccountId, accountId);
          const paid = (company: string) => "Comprobante de pago\nTotal $ 105,00\nEmpresa: " + company;
          const electricity = paid("EDERSA");
          for (const unsafe of [electricity.replace("Comprobante de pago", "Factura"), paid("Proveedor desconocido")]) {
            assert.equal((await readPhoto(unsafe)).reply_markup, undefined);
          }
          for (const [provider, kind, period] of [["Camuzzi Gas del Sur", /\bGas\b/i, current],
            ["Fibra Austral", /\bServicio\b/i, next]] as const) {
            const draft = await readPhoto(paid(provider));
            assert.match(draft.text, kind);
            assert.ok(draft.text.includes(cycle(period)));
            await webhook(callback(update++, confirmation(draft, /registrar pago/i).cancel));
          }
          const reads = telegram.reader.reads;
          const menu = await readPhoto(electricity);
          assert.match(menu.text, /\bLuz\b/i);
          assert.equal(buttonsFor(menu, "pick").length, 2);
          assert.equal(buttonsFor(menu, "save").length, 0);
          const first = await press(chooseMonth(menu, current, /\$105\b/), false);
          const again = await press(buttonsFor(first, "back")[0]!);
          const selected = await press(chooseMonth(again, next, /\$105\b/));
          assert.match(selected.text, /\bLuz\b/i);
          assert.ok(selected.text.includes(cycle(next)));
          assert.deepEqual(await owner.book(), before);
          assert.equal(await proofCount(), initial);
          await confirmPhoto(confirmation(selected, /registrar pago/i).save, true, messageId());
          assert.equal(telegram.reader.reads, reads + 1);
          const after = await owner.book();
          assert.equal(after.revision, before.revision + 1);
          assert.deepEqual(after.movements, before.movements);
          assert.equal(after.payments.length, before.payments.length + 1);
          const payment = after.payments.find(p => p.movementId === target.id);
          assert.ok(payment && !payment.rent && payment.accountId === accountId && payment.amount === "105.00");
          await checkProof(target.id, payment.id);
          const duplicate = await readPhoto(electricity);
          assert.equal(duplicate.reply_markup, undefined);
          assert.match(duplicate.text, /ya tiene un comprobante/);
          assert.deepEqual(await owner.book(), after);
          assert.equal(await proofCount(), initial! + 1);
          assert.equal((await setup({ action: "disconnect" })).statusCode, 200);
        });
      });
    });
  } finally {
    try {
      await cleanProofs?.();
    } finally {
      await app?.close();
      await db?.end();
      process.env.DATABASE_URL = databaseUrl;
      assert.match(schema, /^telegram_test_[a-f0-9]{32}$/);
      await admin.query(`DROP SCHEMA IF EXISTS "${schema}" CASCADE`);
      await admin.end();
    }
  }
});
