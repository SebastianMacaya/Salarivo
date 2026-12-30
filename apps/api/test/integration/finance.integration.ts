import assert from "node:assert/strict";
import { randomUUID } from "node:crypto";
import test from "node:test";
import { cents, decimal, financeSummary, habitReport, loanStatus, suggestCategory, type FinanceData, type Movement } from "@salarivo/finance";
import { Pool } from "pg";
import type { LightMyRequestResponse } from "fastify";

const period = "2021-05", at = "2021-05-10T15:00:00.000Z", asOf = "2021-05-18T20:00:00.000Z";
const origin = "http://localhost:3000", url = "/api/v1/finance";

function row(fields: Partial<Movement>): Movement {
  return { id: randomUUID(), kind: "expense", label: "Comercio sintético", period, currency: "ARS",
    amount: "20.00", certainty: "confirmed", ...fields };
}

function read(response: LightMyRequestResponse, expected: number = 200): FinanceData {
  assert.equal(response.statusCode, expected, response.body);
  assert.equal(response.headers["cache-control"], "no-store");
  return response.json().data;
}

test("personal finances are private, versioned, transactional and scoped to the session", { timeout: 60_000 }, async t => {
  const databaseUrl = process.env.DATABASE_URL!;
  const schema = `finance_test_${randomUUID().replaceAll("-", "")}`;
  const admin = new Pool({ connectionString: databaseUrl });
  let app: Awaited<ReturnType<typeof import("../../src/app.ts")["buildApp"]>> | undefined;
  let db: Pool | undefined;
  try {
    await admin.query(`CREATE SCHEMA "${schema}"`);
    const isolated = new URL(databaseUrl);
    isolated.searchParams.set("options", `-csearch_path=${schema}`);
    process.env.DATABASE_URL = isolated.href;
    const { pool, migrate, currentPipelineFingerprint } = await import("@salarivo/database");
    db = pool;
    await migrate();
    await migrate();
    assert.equal((await pool.query("SELECT count(*)::int AS n FROM schema_migrations WHERE name='finance_relations'")).rows[0].n, 1);
    assert.equal((await pool.query("SELECT count(*)::int AS n FROM schema_migrations WHERE name='personal_finance'")).rows[0].n, 1);
    const [{ buildApp }, { loadConfig }, security] = await Promise.all([
      import("../../src/app.ts"), import("../../src/config.ts"), import("../../src/security.ts"),
    ]);
    const server = app = await buildApp(loadConfig({ ...process.env, APP_ENV: "test", LOG_LEVEL: "silent" }), { provisionStorage: false });
    await server.ready();

    async function createAccount() {
      const id = randomUUID(), token = security.opaqueToken();
      await pool.query("INSERT INTO users(id,email) VALUES ($1,$2)", [id, `${id}@example.test`]);
      await pool.query("INSERT INTO auth_accounts(id,user_id,provider,provider_account_id) VALUES($1,$2,'GOOGLE',$3)", [randomUUID(), id, id]);
      await pool.query(`INSERT INTO legal_acknowledgements(user_id,document_version_id)
        SELECT $1,id FROM (SELECT DISTINCT ON(document_type) id FROM legal_document_versions
          WHERE effective_at<=now() AND published_at<=now() ORDER BY document_type,effective_at DESC,published_at DESC) versions`, [id]);
      await pool.query(`INSERT INTO sessions(id,user_id,token_hash,expires_at,step_up_expires_at)
        VALUES($1,$2,$3,now()+interval '1 hour',now()+interval '10 minutes')`, [randomUUID(), id, security.tokenHash(token)]);
      const headers = { origin, cookie: `${security.sessionCookieName("test")}=${token}`, "x-finance-owner": id };
      return {
        id, headers,
        get: (path = url) => server.inject({ method: "GET", url: path, headers }),
        post: (revision: number, changes: object, requestId = randomUUID()) => server.inject({
          method: "POST", url, headers, payload: { revision, changes, requestId },
        }),
      };
    }
    const owner = await createAccount(), other = await createAccount();
    await t.test("habit imports, references and history are private, repeatable and isolated by owner", async () => {
      const a = await createAccount(), b = await createAccount();
      const habit = { id: randomUUID(), kind: "gaming", label: "Seguimiento sintético", currency: "ARS" } as const;
      const accountId = randomUUID(), requestId = randomUUID();
      const event = { id: randomUUID(), habitId: habit.id, kind: "wallet", value: "7.45", unit: "ARS",
        date: "2021-05-10", confirmed: true, impact: "pending", sourceKey: "source_test_1" };
      const changes = {
        accounts: [{ id: accountId, currency: "ARS", label: "Cuenta sintética" }],
        balances: [{ id: randomUUID(), accountId, amount: "88.12", at }],
        habits: [habit], habitEvents: [event],
      };
      for (let attempt = 0; attempt < 2; attempt++) {
        const data = read(await a.post(0, changes, requestId));
        assert.equal(data.habitEvents.length, 1);
        assert.equal(financeSummary(data, period, { asOf }).ARS.available, "88.12");
        const report = habitReport(data, habit, "2021-05-01", "2021-05-31", asOf);
        assert.equal(report.allocated, "7.45");
        assert.equal(report.loss, null);
      }
      read(await a.post(1, { habitEvents: [{ ...event, id: randomUUID() }] }), 400);
      read(await b.post(0, { habitEvents: [event] }), 400);
      read(await b.post(0, { habits: [habit], habitEvents: [{ ...event, accountId }] }), 400);
      read(await b.post(0, { movements: [row({ habitId: habit.id })] }), 400);
      assert.deepEqual(read(await b.get(url + "/history/" + event.id)), []);
      const own = read(await b.post(0, { habits: [habit], habitEvents: [{ ...event, value: "1.00" }] }));
      assert.equal(own.habitEvents[0]!.value, "1.00");
      read(await a.post(1, { habitEvents: [{ ...event, accountId, impact: "reflected" }] }));
      const current = read(await a.get());
      assert.equal(financeSummary(current, period, { asOf }).ARS.available, "88.12");
      assert.equal(current.habitEvents[0]!.value, "7.45");
      assert.equal((await a.get(url + "/history/" + event.id)).json().data.length, 2);
      assert.equal((await b.get(url + "/history/" + event.id)).json().data.length, 1);
    });
    await t.test("a single bounded history import is atomic and cannot be repeated over existing records", async () => {
      const fresh = await createAccount();
      const movements = Array.from({ length: 301 }, () => row({ excluded: true }));
      read(await fresh.post(0, { movements: Array.from({ length: 1001 }, () => row({})) }), 400);
      assert.equal(read(await fresh.post(0, { movements })).movements.length, 301);
      read(await fresh.post(1, { movements }), 400);
      read(await fresh.post(0, { movements }), 409);
      assert.equal(read(await fresh.get()).revision, 1);
    });
    const accountId = randomUUID(), categoryId = randomUUID(), cardId = randomUUID();
    const opening = { id: randomUUID(), accountId, at: "2021-05-08T14:00:00.000Z", amount: "325.00" };
    const expense = row({ categoryId }), deposit = row({ kind: "income", amount: "123.45" });
    const first = {
      accounts: [{ id: accountId, label: "Caja de prueba", currency: "ARS" }],
      balances: [opening], cards: [{ id: cardId, label: "Crédito" }],
      categories: [{ id: categoryId, label: "Jardín" }],
      rules: [{ id: randomUUID(), categoryId, pattern: "Comercio" }],
      movements: [expense, deposit],
      payments: [{ id: randomUUID(), movementId: deposit.id, accountId, amount: deposit.amount, at: opening.at, reflected: true }],
    };
    const payment = { id: randomUUID(), movementId: expense.id, accountId, amount: "8.70", at };
    const summary = (data: FinanceData) => financeSummary(data, period, { asOf }).ARS;
    let revision = 0;
    async function save(changes: object) {
      const saved = read(await owner.post(revision, changes));
      assert.equal(saved.revision, ++revision);
      return saved;
    }
    const reject = async (changes: object) => read(await owner.post(revision, changes), 400);

    await t.test("authentication, trusted origin, idempotent account creation and personal rules", async () => {
      const requestId = randomUUID();
      read(await server.inject({ method: "GET", url }), 401);
      read(await server.inject({ method: "GET", url, headers: { cookie: owner.headers.cookie } }), 409);
      const stale = { ...owner.headers, cookie: other.headers.cookie };
      read(await server.inject({ method: "GET", url, headers: stale }), 409);
      read(await server.inject({ method: "GET", url: url + "/history/" + deposit.id, headers: stale }), 409);
      read(await server.inject({ method: "POST", url, headers: stale, payload: { revision, requestId, changes: first } }), 409);
      read(await server.inject({ method: "POST", url, headers: { origin }, payload: { revision, requestId, changes: first } }), 401);
      read(await server.inject({ method: "POST", url, headers: { ...owner.headers, origin: "https://example.test" },
        payload: { revision, requestId, changes: first } }), 403);
      assert.equal(read(await owner.get()).revision, 0);
      const results = await Promise.all([owner.post(0, first, requestId), owner.post(0, first, requestId)]);
      for (const response of results) {
        const data = read(response);
        assert.equal(data.revision, 1);
        assert.equal(data.movements.length, 2);
        assert.equal(summary(data).projected, "305.00");
        assert.equal(summary(data).income, "123.45");
        assert.equal(suggestCategory(data, expense.label), categoryId);
      }
      revision = 1;
      read(await owner.post(0, { movements: [expense] }, requestId), 409);
      assert.deepEqual(read(await other.get()).movements, []);
      assert.deepEqual(read(await other.get(url + "/history/" + expense.id)), []);
      read(await other.post(0, { movements: [expense] }), 400);
      read(await other.post(0, { payments: [payment] }), 400);
      read(await other.post(0, { balances: [opening] }), 400);
      const own = read(await other.post(0, { categories: [{ id: categoryId, label: "Solo del segundo usuario" }] }, requestId));
      assert.equal(suggestCategory(own, expense.label), undefined);
      assert.equal(read(await owner.get()).categories[0]?.label, "Jardín");
    });

    await t.test("invalid amounts, dates and references reject the whole batch without advancing its revision", async () => {
      for (const amount of [20, "1e2", "-8", "2.001", "10000000000000000.00", null, "0.00"]) {
        await reject({ movements: [{ ...expense, amount }] });
      }
      await reject({ balances: [{ ...opening, amount: "80" }] });
      await reject({ balances: [{ ...opening, id: randomUUID() }] });
      await reject({ categories: [{ id: randomUUID(), label: "No debe persistirse" }], movements: [row({ date: "2021-02-29" })] });
      await reject({ movements: [row({ categoryId: randomUUID() })] });
      await reject({ payments: [{ ...payment, at: "2999-01-01T10:00:00.000Z" }] });
      await reject({ movements: [row({ kind: "purchase" })] });
      await reject({ movements: [row({ unbilled: true })] });
      await reject({ cards: [{ id: cardId, label: "Test " + "0000 ".repeat(4) }] });
      await reject({ cards: [{ id: cardId, label: "Crédito", additional: ["0".repeat(15)] }] });
      await reject({ receipts: [{ userId: owner.id }] });
      await reject({ movements: [{ ...expense, owner: owner.id }] });
      await reject({ movements: Array.from({ length: 301 }, () => row({})) });
      // This passes the structural checks but exceeds the per-record byte
      // budget after the preceding versions have been marked superseded.
      const steps = Array.from({ length: 100 }, (_, n) => ({
        period: String(2010 + Math.floor(n / 12)) + "-" + String(n % 12 + 1).padStart(2, "0"),
        percent: "1.5", source: "á".repeat(140),
      }));
      await reject({ categories: [{ id: categoryId, label: "Cambio sin confirmar" }], scenarios: [{
        id: randomUUID(), type: "rent", label: "Serie de prueba", currency: "ARS", basePeriod: "2010-01",
        baseAmount: "30.00", cumulative: true, steps,
      }] });
      assert.equal((await pool.query("SELECT count(*)::int AS n FROM finance_changes WHERE user_id=$1", [owner.id])).rows[0].n, 1);
      assert.equal(read(await owner.get()).categories[0]?.label, "Jardín");
      assert.equal(read(await owner.get()).categories.length, 1);
      assert.equal(read(await owner.get()).revision, revision);
    });

    await t.test("concurrent payment, stale editor, reversal, correction and revision history", async () => {
      const race = await Promise.all([owner.post(revision, { payments: [payment] }), owner.post(revision, { payments: [payment] })]);
      assert.deepEqual(race.map(r => r.statusCode).sort(), [200, 409]);
      const paid = read(await owner.get());
      assert.equal(paid.revision, ++revision);
      assert.equal(summary(paid).balance, "316.30");
      assert.equal(summary(paid).pending, "11.30");
      assert.equal(summary(paid).projected, "305.00");
      await reject({ movements: [{ ...expense, kind: "income" }] });
      await reject({ movements: [{ ...expense, cancelled: true }] });
      await reject({ payments: [{ ...payment, amount: "9.50" }] });
      await reject({ payments: [{ ...payment, id: randomUUID(), amount: "11.31" }] });
      const replacement = { ...payment, id: randomUUID(), amount: "11.00" };
      const corrected = await save({ payments: [{ ...payment, reversed: true }, replacement] });
      assert.equal(summary(corrected).balance, "314.00");
      assert.equal(summary(corrected).projected, "305.00");
      const reversed = await save({ payments: [{ ...replacement, reversed: true }] });
      assert.equal(summary(reversed).balance, "325.00");
      assert.equal(summary(reversed).pending, "20.00");
      const path = url + "/history/" + payment.id;
      const history = (await owner.get(path)).json().data;
      assert.equal(history.length, 2);
      assert.equal(history[0].reversed, true);
      assert.equal(history[1].reversed, undefined);
      assert.deepEqual((await owner.get(path + "?before=" + history[0].revision)).json().data, [history[1]]);
      assert.deepEqual((await other.get(path)).json().data, []);
    });

    const documentId = randomUUID();
    await t.test("only a completed active payroll can be linked to an existing deposit, exactly once", async () => {
      const batchId = randomUUID(), uploadId = randomUUID(), runId = randomUUID();
      await pool.query(`INSERT INTO import_batches(id,user_id,idempotency_key,request_fingerprint)
        VALUES($1::uuid,$2,$1::text,$3)`, [batchId, owner.id, "a".repeat(64)]);
      await pool.query(`INSERT INTO import_batch_items(id,user_id,batch_id,client_item_key,ordinal,original_filename,declared_mime_type,expected_size_bytes)
        VALUES($1::uuid,$2,$3,$1::text,0,'synthetic.pdf','application/pdf',128)`, [documentId, owner.id, batchId]);
      await pool.query(`INSERT INTO upload_sessions(id,user_id,batch_id,item_id,object_key,expected_size_bytes,expected_mime_type,expires_at)
        VALUES($1,$2,$3,$4,$5,128,'application/pdf',now()+interval '1 hour')`, [uploadId, owner.id, batchId, documentId, `synthetic/${documentId}`]);
      await pool.query(`INSERT INTO documents(id,user_id,import_batch_id,import_batch_item_id,upload_session_id,object_key,original_filename,
        declared_mime_type,size_bytes,security_status,classification_status,document_type,processing_status,retention_policy)
        VALUES($1,$2,$3,$1,$4,$5,'synthetic.pdf','application/pdf',128,'CLEAN','SUPPORTED','PAYROLL','NEEDS_REVIEW','KEEP_ORIGINAL')`,
        [documentId, owner.id, batchId, uploadId, `synthetic/${documentId}`]);
      await pool.query(`INSERT INTO extraction_runs(id,user_id,document_id,processing_version,status,extractor_name,extractor_version,
        parser_version,normalizer_version,pipeline_fingerprint,finished_at)
        VALUES($1,$2,$3,1,'COMPLETED','synthetic','7','8','6',$4,now())`, [runId, owner.id, documentId, currentPipelineFingerprint]);
      await pool.query("UPDATE documents SET active_extraction_run_id=$1 WHERE id=$2", [runId, documentId]);
      await pool.query(`INSERT INTO payroll_settlements(id,user_id,document_id,extraction_run_id,settlement_ordinal,
        payroll_period,settlement_type,is_recurring,currency_code,gross_amount,net_amount)
        VALUES($1,$2,$3,$4,1,'2021-04-01','NORMAL',true,'ARS',140.20,122.90)`, [randomUUID(), owner.id, documentId, runId]);
      const link = { movements: [{ ...deposit, documentId }] };
      assert.deepEqual(read(await owner.get()).receipts, []);
      await reject(link);
      await pool.query("UPDATE documents SET processing_status='COMPLETED' WHERE id=$1", [documentId]);
      assert.deepEqual(read(await other.get()).receipts, []);
      read(await other.post(1, link), 400);
      const linked = await save(link);
      assert.equal(linked.receipts[0]?.net, "122.90");
      assert.equal(linked.receipts[0]?.gross, "140.20");
      assert.equal(linked.movements.length, 2);
      assert.equal(summary(linked).income, "123.45");
      assert.equal(summary(linked).balance, "325.00");
      await reject({ movements: [row({ kind: "income", documentId })] });
      await reject({ movements: [{ ...expense, documentId }] });
      assert.equal(read(await owner.get()).movements.find(m => m.id === deposit.id)?.documentId, documentId);
    });

    const sourceId = "d".repeat(64);
    await t.test("import reconciliation, duplicates, manual categories, statement versus consumption and FX history", async () => {
      const imported = row({ kind: "purchase", source: "xlsx", sourceId, sourceRow: "s1r5", cardId });
      const bill = row({ kind: "statement", cardId, amount: "51.00" });
      const pending = await save({ movements: [{ ...imported, unbilled: true }, bill] });
      assert.equal(summary(pending).pending, "91.00");
      await reject({ movements: [{ ...bill, unbilled: true }] });
      await reject({ movements: [{ ...bill, id: randomUUID() }] });
      await reject({ payments: [{ ...payment, id: randomUUID(), movementId: imported.id }] });
      const evidence = [{ source: "pdf", sourceId: "f".repeat(64), sourceRow: "p1r2" }];
      const reconciled = await save({ movements: [{ ...imported, categoryId, evidence, unbilled: false }] });
      assert.equal(summary(reconciled).pending, "71.00");
      assert.equal(summary(reconciled).consumption, summary(pending).consumption);
      await reject({ movements: [{ ...imported, id: randomUUID() }] });
      await reject({ movements: [{ ...imported, id: randomUUID(), ...evidence[0] }] });
      await reject({ movements: [{ ...imported, categoryId }] });
      const rate = { id: randomUUID(), label: "Cotización", buy: "84.0012", sell: "87.123456789012", source: "Manual", at };
      await reject({ rates: [{ ...rate, sell: "0" }] });
      const saved = await save({ rates: [rate], movements: [{ ...imported, sourceRow: "s1r6", id: randomUUID() }] });
      assert.equal(saved.movements.find(m => m.id === imported.id)?.categoryId, categoryId);
      assert.equal(summary(saved).consumption, "60.00");
      assert.equal(summary(saved).pending, "71.00");
      assert.equal(read(await owner.get()).rates[0]?.sell, rate.sell);
      assert.deepEqual(read(await other.get()).rates, []);
    });

    await t.test("a payment control references one matching payment and reopens atomically upon reversal", async () => {
      const before = read(await owner.get());
      const bill = before.movements.find(m => m.kind === "statement")!;
      const partial = { ...payment, id: randomUUID(), movementId: bill.id, amount: "19.40" };
      const control = row({ kind: "control", method: "payment", cardId, paymentId: partial.id, amount: "19.4",
        reconciled: true, excluded: true, source: "pdf", sourceId, sourceRow: "p2r6" });
      const extra = { id: randomUUID(), label: "Otra tarjeta" };
      await reject({ movements: [control] });
      const paid = await save({ payments: [partial], cards: [extra] });
      read(await other.post(1, { cards: [{ id: cardId, label: "Otro titular" }], movements: [control] }), 400);
      const depositPayment = paid.payments.find(p => p.movementId === deposit.id)!;
      for (const fields of [
        { cardId: extra.id }, { amount: "19.30" }, { currency: "USD" }, { kind: "expense" }, { method: "other" },
        { certainty: "estimated" }, { reconciled: false }, { excluded: false }, { cancelled: true },
        { paymentId: depositPayment.id, amount: depositPayment.amount },
      ]) await reject({ movements: [{ ...control, ...fields }] });
      const linked = await save({ movements: [control] });
      assert.deepEqual(summary(linked), summary(paid));
      assert.equal(summary(linked).projected, summary(before).projected);
      await reject({ movements: [{ ...control, id: randomUUID(), sourceRow: "p2r9" }] });
      const reversed = await save({ payments: [{ ...partial, reversed: true }] });
      const current = read(await owner.get()).movements.find(m => m.id === control.id)!;
      assert.equal(current.reconciled, false);
      assert.equal(current.paymentId, undefined);
      assert.equal(current.sourceRow, control.sourceRow);
      assert.equal(summary(reversed).partial, true);
      assert.equal(summary(reversed).balance, summary(before).balance);
      assert.equal(summary(reversed).pending, summary(before).pending);
      await reject({ movements: [control] });
      const history = (await owner.get(url + "/history/" + control.id)).json().data;
      assert.equal(history[0].revision, reversed.revision);
      assert.equal(history[1].paymentId, partial.id);
      const replacement = { ...partial, id: randomUUID() };
      const corrected = await save({ payments: [replacement], movements: [{ ...control, paymentId: replacement.id }] });
      assert.deepEqual(summary(corrected), summary(linked));
    });

    await t.test("payoff is an alternative projection until paid, and reversal restores the original schedule", async () => {
      const loan = { id: randomUUID(), label: "Préstamo variable", currency: "ARS", type: "uva",
        principal: "320.00", total: 6, paid: 2, payoffStatus: "planned" };
      const installment = row({ kind: "loan", loanId: loan.id, period: "2021-06", amount: null, certainty: "unknown",
        reference: "11.10", installment: 3, due: "2021-05-31" });
      const payoff = row({ kind: "payoff", loanId: loan.id, amount: "109.20", certainty: "estimated" });
      const planned = await save({ loans: [loan], movements: [installment, payoff] });
      assert.equal(loanStatus(planned, planned.loans[0]!, asOf).pending, 4);
      assert.equal(financeSummary(planned, "2021-06", { asOf }).ARS.pending, "0.00");
      await reject({ movements: [{ ...installment, installment: 7 }] });
      await reject({ movements: [{ ...installment, id: randomUUID() }] });
      await reject({ movements: [{ ...payoff, id: randomUUID() }] });
      const confirmed = { ...payoff, certainty: "confirmed" };
      const settled = { ...payment, id: randomUUID(), amount: payoff.amount, movementId: payoff.id };
      const closed = await save({ movements: [confirmed], payments: [settled] });
      assert.equal(loanStatus(closed, closed.loans[0]!, asOf).closed, true);
      const discard = { loans: [{ ...loan, payoffStatus: "discarded" }], movements: [{ ...confirmed, excluded: true }] };
      await reject(discard);
      await reject({ movements: [{ ...installment, certainty: "confirmed", amount: "15.00" }],
        payments: [{ ...payment, id: randomUUID(), movementId: installment.id, at: asOf }] });
      const reopened = await save({ ...discard, payments: [{ ...settled, reversed: true }] });
      assert.equal(loanStatus(reopened, reopened.loans[0]!, asOf).closed, false);
      assert.equal(financeSummary(reopened, "2021-06", { asOf }).ARS.pending, "11.10");
    });

    await t.test("reserves and reconciliation links use one private, reversible revision", async () => {
      const hold = row({ amount: "18.40", reserved: "18.40", reserveAccountId: accountId,
        reservationOnly: true, certainty: "estimated", tags: ["Casa"], voucher: "Referencia de prueba" });
      read(await other.post(1, { movements: [hold] }), 400);
      const before = summary(read(await owner.get()));
      const held = summary(await save({ movements: [hold] }));
      assert.equal(held.assets, before.assets);
      assert.equal(held.reserved, "18.40");
      const cut = { id: randomUUID(), accountId, amount: decimal(cents(before.assets!) - 1800n),
        difference: "-18.00", treatment: "review", at: asOf };
      const updated = summary(await save({ balances: [cut] }));
      assert.equal(updated.reserved, "18.40");
      const actual = { ...hold, originalAmount: hold.amount, amount: "18.00", certainty: "confirmed" };
      const settled = { id: randomUUID(), movementId: hold.id, amount: actual.amount, accountId, at: asOf,
        reflected: true, method: "Débito" };
      const linked = { ...cut, treatment: "linked", movementId: hold.id, paymentId: settled.id };
      await reject({ balances: [linked], payments: [{ ...settled, reflected: false }] });
      await save({ movements: [actual], balances: [linked], payments: [settled] });
      const after = summary(read(await owner.get()));
      assert.equal(after.assets, updated.assets);
      assert.equal(after.reserved, "0.00");
      const reversed = await save({ payments: [{ ...settled, reversed: true }] });
      const current = reversed.balances.find(b => b.id === cut.id)!;
      assert.equal(current.treatment, "review");
      assert.equal(current.paymentId, undefined);
      assert.equal(current.movementId, undefined);
      assert.equal(summary(reversed).assets, updated.assets);
      const history = (await owner.get(url + "/history/" + cut.id)).json().data;
      assert.equal(history[0].revision, reversed.revision);
      assert.equal(history[1].paymentId, settled.id);
      assert.deepEqual((await other.get(url + "/history/" + cut.id)).json().data, []);
    });

    await t.test("wallet preferences, designs and related accounts are isolated even if two users submit the same IDs", async () => {
      const before = read(await owner.get());
      const settings = { id: randomUUID(), mode: "calendar", businessDays: 1, holidays: [], workdays: [], paydays: [],
        carry: false, accountView: "compact", hideLast4: true, expenseAccountId: accountId, incomeAccountId: accountId };
      const debit = { id: randomUUID(), label: "Débito sintético", kind: "debit", accountId };
      const extra = { id: randomUUID(), label: "Adicional sintética", additionalOf: cardId };
      const changed = { ...before.accounts.find(a => a.id === accountId)!, institutionId: "bank-test", hidden: true,
        appearance: { primary: "#aabbcc", style: "solid" }, order: 2, favorite: true };
      const changes = { accounts: [changed], cards: [debit, extra], settings: [settings] };
      read(await server.inject({ method: "POST", url, headers: { ...other.headers, "x-finance-owner": owner.id },
        payload: { revision, requestId: randomUUID(), changes } }), 409);
      await save(changes);
      for (const foreign of [{ cards: [debit] }, { cards: [extra] }, { settings: [settings] }]) {
        read(await other.post(1, foreign), 400);
      }
      for (const id of [debit.id, extra.id, accountId, settings.id]) {
        assert.deepEqual(read(await other.get(url + "/history/" + id)), []);
      }
      const second = read(await other.post(1, { accounts: [{ id: accountId, label: "Otra", currency: "ARS" }],
        cards: [{ ...debit, label: "Débito del segundo usuario" }], settings: [{ ...settings, accountView: "cards", hideLast4: false }] }));
      assert.equal(second.accounts[0]?.appearance, undefined);
      assert.equal(second.settings[0]?.hideLast4, false);
      const current = read(await owner.get());
      assert.deepEqual(current.accounts.find(a => a.id === accountId)?.appearance, changed.appearance);
      assert.equal(current.cards.find(c => c.id === debit.id)?.label, debit.label);
      assert.equal(current.cards.find(c => c.id === extra.id)?.additionalOf, cardId);
      assert.equal(current.settings[0]?.hideLast4, true);
      assert.equal(current.settings[0]?.expenseAccountId, accountId);
      assert.equal(current.settings[0]?.accountView, "compact");
      assert.equal(summary(current).assets, summary(before).assets);
    });
    await t.test("journey decisions and payment instruments share the book's isolation and revision lock", async () => {
      const before = read(await owner.get());
      const instrumentId = before.cards.find(c => c.kind === "debit" && c.accountId === accountId)!.id;
      const movement = row({ amount: "2.49" });
      const part = { id: randomUUID(), movementId: movement.id, accountId, instrumentId, amount: movement.amount, at };
      const relation = { id: randomUUID(), recordId: movement.id, relatedId: deposit.id, kind: "route", status: "confirmed" };
      const saved = await save({ movements: [movement], payments: [part], relations: [relation] });
      assert.equal(saved.relations[0]?.relatedId, deposit.id);
      assert.equal(saved.payments.find(p => p.id === part.id)?.instrumentId, instrumentId);
      await reject({ relations: [{ ...relation, relatedId: expense.id }] });
      const second = read(await other.get());
      read(await other.post(second.revision, { movements: [movement], relations: [relation] }), 400);
      read(await other.post(second.revision, { relations: [{ ...relation, relatedId: movement.id, recordId: deposit.id }] }), 400);
      const isolated = await createAccount();
      read(await isolated.post(0, { accounts: first.accounts, movements: [movement], payments: [part] }), 400);
      assert.equal(read(await isolated.get()).revision, 0);
      assert.deepEqual(read(await other.get(url + "/history/" + relation.id)), []);
      const removed = { ...relation, status: "removed" };
      const requestId = randomUUID();
      const previousRevision = revision;
      for (const result of await Promise.all([owner.post(revision, { relations: [removed] }, requestId),
        owner.post(revision, { relations: [removed] }, requestId)])) {
        const data = read(result);
        assert.equal(data.revision, previousRevision + 1);
        assert.equal(data.relations[0]?.status, "removed");
        assert.deepEqual(summary(data), summary(saved));
      }
      revision++;
      read(await owner.post(previousRevision, { relations: [relation] }), 409);
      assert.equal((await owner.get(url + "/history/" + relation.id)).json().data.length, 2);
    });
    await t.test("privacy export excludes identifiers, source fingerprints and the other owner's data", async () => {
      const exportStart = await server.inject({ method: "POST", url: "/api/v1/privacy/exports", headers: owner.headers, payload: {} });
      assert.equal(exportStart.statusCode, 201, exportStart.body);
      const path = exportStart.json().data.downloadUrl;
      assert.equal((await other.get("/api/v1/privacy/exports/" + exportStart.json().data.id)).statusCode, 404);
      const denied = await other.get(path);
      assert.equal(denied.statusCode, 409);
      assert.equal(denied.json().error.code, "EXPORT_NOT_READY");
      const response = await owner.get(path);
      assert.equal(response.statusCode, 200);
      const contents = JSON.stringify(response.json().finances);
      assert.ok(contents.includes("relations") && contents.includes("removed"));
      assert.ok(contents.includes("Jardín") && contents.includes("123.45"));
      assert.ok(contents.includes("bank-test") && contents.includes("#aabbcc") && contents.includes("compact"));
      assert.doesNotMatch(contents, /"(?:id|\w+Id|\w+_id)"\s*:/);
      for (const hidden of [owner.id, documentId, categoryId, accountId, cardId, sourceId, "Solo del segundo usuario", "Débito del segundo usuario"]) {
        assert.ok(!contents.includes(hidden));
      }
      assert.doesNotMatch(JSON.stringify((await pool.query("SELECT metadata_no_sensitive FROM audit_events")).rows), /123\.45|Jardín/);
    });
    await t.test("deleting the receipt detaches the income and deleting an account cascades only its own history", async () => {
      await pool.query("DELETE FROM documents WHERE id=$1 AND user_id=$2", [documentId, owner.id]);
      const book = read(await owner.get());
      assert.equal(book.movements.find(m => m.id === deposit.id)?.documentId, undefined);
      assert.equal(book.movements.find(m => m.id === deposit.id)?.amount, "123.45");
      await pool.query("DELETE FROM users WHERE id=$1", [owner.id]);
      for (const table of ["finance_books", "finance_changes", "finance_records"]) {
        assert.equal((await pool.query(`SELECT 1 FROM ${table} WHERE user_id=$1`, [owner.id])).rowCount, 0);
      }
      read(await owner.get(), 401);
      assert.equal(read(await other.get()).categories.length, 1);
    });
  } finally {
    await app?.close();
    await db?.end();
    process.env.DATABASE_URL = databaseUrl;
    assert.match(schema, /^finance_test_[a-f0-9]{32}$/);
    await admin.query(`DROP SCHEMA IF EXISTS "${schema}" CASCADE`);
    await admin.end();
  }
});
