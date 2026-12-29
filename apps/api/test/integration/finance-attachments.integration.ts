import assert from "node:assert/strict";
import { randomUUID } from "node:crypto";
import test from "node:test";
import { Pool } from "pg";

const url = "/api/v1/finance/attachments";

test("finance attachments, signed downloads, cleanup and optional suggestions stay owner scoped", { timeout: 60_000 }, async () => {
  const databaseUrl = process.env.DATABASE_URL!;
  const schema = "finance_files_" + randomUUID().replaceAll("-", "");
  const admin = new Pool({ connectionString: databaseUrl });
  let app: Awaited<ReturnType<typeof import("../../src/app.ts")["buildApp"]>> | undefined;
  let db: Pool | undefined;
  const cleanup: Array<() => Promise<void>> = [];
  try {
    await admin.query(`CREATE SCHEMA "${schema}"`);
    const isolated = new URL(databaseUrl);
    isolated.searchParams.set("options", "-csearch_path=" + schema);
    process.env.DATABASE_URL = isolated.href;
    const { pool, migrate, withTransaction } = await import("@salarivo/database");
    db = pool;
    await migrate();
    const [{ buildApp }, { loadConfig }, security, { createStorage }, { lockR2PhysicalStorageBytes }] = await Promise.all([
      import("../../src/app.ts"), import("../../src/config.ts"), import("../../src/security.ts"),
      import("../../src/storage.ts"), import("../../src/r2-capacity.ts"),
    ]);
    const config = loadConfig({ ...process.env, APP_ENV: "test", LOG_LEVEL: "silent", MAX_USER_DOCUMENTS: "1" });
    const storage = createStorage(config);
    const server = app = await buildApp(config, { storage, provisionStorage: true });
    await server.ready();

    async function account() {
      const id = randomUUID(), token = security.opaqueToken();
      await pool.query("INSERT INTO users(id,email) VALUES ($1,$2)", [id, id + "@example.test"]);
      await pool.query("INSERT INTO auth_accounts(id,user_id,provider,provider_account_id) VALUES($1,$2,'GOOGLE',$3)", [randomUUID(), id, id]);
      await pool.query(`INSERT INTO legal_acknowledgements(user_id,document_version_id)
        SELECT $1,id FROM (SELECT DISTINCT ON(document_type) id FROM legal_document_versions
          WHERE effective_at<=now() AND published_at<=now() ORDER BY document_type,effective_at DESC,published_at DESC) versions`, [id]);
      await pool.query(`INSERT INTO sessions(id,user_id,token_hash,expires_at,step_up_expires_at)
        VALUES ($1,$2,$3,now()+interval '1 hour',now()+interval '10 minutes')`, [randomUUID(), id, security.tokenHash(token)]);
      const headers = { origin: config.publicOrigin, cookie: security.sessionCookieName("test") + "=" + token, "x-finance-owner": id };
      const post = (path: string, payload: object = {}) => server.inject({ method: "POST", url: url + path, payload, headers });
      const remove = (fileId: string) => server.inject({ method: "DELETE", url: url + "/" + fileId, headers });
      return { id, headers, post, remove };
    }
    const owner = await account(), other = await account();
    const movementIds = [randomUUID(), randomUUID()], paymentIds = [randomUUID()], leaseIds = [randomUUID()];
    const targets = { movementIds, paymentIds, leaseIds };
    await pool.query("INSERT INTO finance_books(user_id,revision) VALUES ($1,1)", [owner.id]);
    await pool.query("INSERT INTO finance_changes(user_id,request_id,revision,fingerprint) VALUES ($1,$2,1,$3)",
      [owner.id, randomUUID(), "0".repeat(64)]);
    for (const [collection, ids] of Object.entries({ movements: movementIds, payments: paymentIds, leases: leaseIds })) {
      await pool.query(`INSERT INTO finance_records(user_id,id,revision,collection,payload,created_at,updated_at)
        SELECT $1, unnest($2::uuid[]), 1, $3, '{}', now(), now()`, [owner.id, ids, collection]);
    }
    const pdf = new Blob(["%PDF-1.4\nsynthetic upload\n%%EOF"], { type: "application/pdf" });
    const body = { ...targets, size: pdf.size, mimeType: "application/pdf", kind: "statement", readText: true };
    assert.equal((await other.post("", body)).statusCode, 404);
    assert.equal((await owner.post("", { ...body, paymentIds: movementIds })).statusCode, 404);
    assert.equal((await owner.post("", { ...body, mimeType: "text/html" })).statusCode, 400);
    assert.equal((await owner.post("", { ...body, leaseIds: [] })).statusCode, 400);
    assert.equal((await owner.post("", { ...body, kind: "invoice" })).statusCode, 400);
    assert.equal((await owner.post("", { ...body, filename: "unused.pdf" })).statusCode, 400);
    assert.equal((await server.inject({ method: "POST", url, payload: body,
      headers: { ...owner.headers, "x-finance-owner": other.id } })).statusCode, 409);
    const issued = await owner.post("", body);
    assert.equal(issued.statusCode, 201);
    const ticket = issued.json().data as { id: string; fields: Record<string, string>; url: string };
    const id = ticket.id;
    const row = (await pool.query("SELECT incoming_key, object_key FROM finance_attachments WHERE id = $1", [id])).rows[0];
    for (const key of [row.incoming_key, row.object_key]) cleanup.push(() => storage.deleteObject(key));
    assert.equal(await withTransaction(lockR2PhysicalStorageBytes), 2n * BigInt(pdf.size));
    assert.equal((await owner.post("", body)).statusCode, 409);
    assert.equal((await owner.post("/list", targets)).json().data.attachments.length, 0);
    const complete = "/" + id + "/complete", download = "/" + id + "/download", text = "/" + id + "/text";
    assert.equal((await owner.post(complete)).statusCode, 409);
    assert.equal((await other.post(complete)).statusCode, 404);
    const form = new FormData();
    for (const [key, value] of Object.entries(ticket.fields)) form.append(key, value);
    form.append("file", pdf, "synthetic.pdf");
    assert.equal((await fetch(ticket.url, { method: "POST", body: form })).status, 204);
    for (const response of await Promise.all([owner.post(complete), owner.post(complete)])) {
      assert.deepEqual(response.json().data, { id, status: "pending" });
    }
    assert.equal((await owner.post(download)).statusCode, 404);
    assert.equal((await owner.post(text)).statusCode, 404);
    assert.equal((await other.post("/list", targets)).statusCode, 404);
    assert.equal(await withTransaction(lockR2PhysicalStorageBytes), 2n * BigInt(pdf.size));
    assert.equal((await pool.query("SELECT 1 FROM documents")).rowCount, 0);

    // The worker security gates are exercised separately in its integration suite.
    await pool.query("UPDATE finance_attachments SET status='READY' WHERE id=$1", [id]);
    await pool.query(`INSERT INTO finance_attachment_suggestions(attachment_id,pages,partial,sha256)
      VALUES ($1,ARRAY['Total de ejemplo'],false,repeat('0',64))`, [id]);
    for (const subset of [{ ...targets, leaseIds: [] }, { movementIds: [], paymentIds: [], leaseIds }]) {
      const listed = await owner.post("/list", subset);
      assert.equal(listed.headers["cache-control"], "no-store");
      assert.doesNotMatch(listed.body, /incoming|documents\/|synthetic|Total de ejemplo|https?:/);
      const [file] = listed.json().data.attachments;
      assert.equal(file.status, "ready");
      assert.ok(file.textAvailable);
      assert.deepEqual(file.movementIds, movementIds);
      assert.deepEqual(file.paymentIds, paymentIds);
      assert.deepEqual(file.leaseIds, leaseIds);
    }
    assert.equal((await other.post(download)).statusCode, 404);
    assert.equal((await other.post(text)).statusCode, 404);
    assert.equal((await other.remove(id)).statusCode, 404);
    assert.equal((await owner.post(text)).json().data.pages[0], "Total de ejemplo");
    const signed = await owner.post(download);
    assert.equal(signed.headers["cache-control"], "no-store");
    assert.equal((await fetch(signed.json().data.url)).status, 200);
    await pool.query("UPDATE sessions SET step_up_expires_at=NULL WHERE user_id=$1", [owner.id]);
    assert.equal((await owner.post(download)).statusCode, 403);
    assert.equal((await owner.post(text)).statusCode, 403);
    assert.equal((await owner.remove(id)).statusCode, 403);
    await pool.query("UPDATE sessions SET step_up_expires_at=now()+interval '5 minutes' WHERE user_id=$1", [owner.id]);
    await pool.query("UPDATE finance_attachment_suggestions SET expires_at=now()-interval '1 second' WHERE attachment_id=$1", [id]);
    assert.equal((await owner.post(text)).statusCode, 404);
    assert.equal((await owner.remove(id)).statusCode, 200);
    assert.equal((await owner.post(download)).statusCode, 404);
    assert.equal((await pool.query("SELECT 1 FROM finance_attachment_suggestions")).rowCount, 0);
    assert.equal((await pool.query("SELECT 1 FROM finance_records")).rowCount, 4);
    assert.equal((await pool.query("SELECT 1 FROM storage_deletion_tombstones")).rowCount, 2);
    assert.equal(await withTransaction(lockR2PhysicalStorageBytes), 2n * BigInt(pdf.size));

    const abandoned = (await owner.post("", body)).json().data.id;
    await pool.query("UPDATE finance_attachments SET expires_at=now()-interval '1 second' WHERE id=$1", [abandoned]);
    assert.equal((await owner.post("/" + abandoned + "/complete")).statusCode, 409);
    const worker = await import(new URL("../../../worker-documents/src/index.ts", import.meta.url).href);
    await worker.cleanupFinanceAttachments();
    assert.equal((await pool.query("SELECT 1 FROM finance_attachments")).rowCount, 0);
    assert.equal((await pool.query("SELECT 1 FROM storage_deletion_tombstones")).rowCount, 3);
    assert.equal(await withTransaction(lockR2PhysicalStorageBytes), 4n * BigInt(pdf.size));

    // Account deletion must schedule both keys even for an unfinished upload.
    const open = await owner.post("", body);
    assert.equal(open.statusCode, 201);
    const deletion = await server.inject({
      method: "DELETE", url: "/api/v1/privacy/account", headers: owner.headers,
      payload: { confirmation: "ELIMINAR", receiptToken: security.opaqueToken() },
    });
    assert.equal(deletion.statusCode, 202);
    assert.equal((await owner.post("/list", targets)).statusCode, 401);
    assert.equal((await pool.query("SELECT status FROM finance_attachments")).rows[0].status, "DELETED");
    assert.equal((await pool.query("SELECT 1 FROM storage_deletion_tombstones")).rowCount, 4);
    assert.equal(await withTransaction(lockR2PhysicalStorageBytes), 6n * BigInt(pdf.size));
  } finally {
    await Promise.allSettled(cleanup.map(remove => remove()));
    await app?.close();
    await db?.end();
    process.env.DATABASE_URL = databaseUrl;
    assert.match(schema, /^finance_files_[a-f0-9]{32}$/);
    await admin.query(`DROP SCHEMA IF EXISTS "${schema}" CASCADE`);
    await admin.end();
  }
});
