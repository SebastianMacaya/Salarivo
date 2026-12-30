import assert from "node:assert/strict";
import { createHash, randomBytes, randomUUID } from "node:crypto";
import test from "node:test";
import { crc32, deflateSync, inflateSync } from "node:zlib";
import { Pool } from "pg";
import { confirmTicketAmount, ticketPage } from "../../src/telegram-amount.ts";
import { protectToken } from "../../src/telegram-photos.ts";

// A synthetic TSV and six glyphs, with the decimal separator at the foot of the line.
// Use the API's actual crop encoder so the provider sees an amount mask, never the page.
async function syntheticCrop() {
  const width = 160, height = 100;
  const pixels = Buffer.alloc(width * height, 255);
  const tsv = [
    [1, 1, 0, 0, 50, 16, 99, "TICKET"],
    [2, 1, 0, 40, 50, 16, 99, "TOTAL"],
    [2, 2, 56, 40, 22, 16, 99, "ARS"],
    [2, 3, 90, 40, 34, 16, 45, "123,,45"],
  ].map(row => [5, 1, 1, 1, ...row].join("\t")).join("\n");
  for (let i = 0; i < 6; i++) {
    for (let y = i === 3 ? 52 : 40; y < 56; y++) {
      const start = y * width + 90 + i * 6;
      pixels.fill(0, start, start + 4);
    }
  }
  const page = ticketPage(tsv, width, height);
  assert.ok(page?.candidate);
  let crop: Buffer | undefined;
  await confirmTicketAmount(page, page, pixels, width, async png => {
    crop = Buffer.from(png);
    return null;
  });
  assert.ok(crop);
  assert.ok(crop.length >= 1024);
  return crop;
}

// Preserve the dimensions and pixels of the valid PNG. Only its compressed size changes.
function compactCrop(crop: Buffer) {
  const packed = deflateSync(inflateSync(crop.subarray(41, -16)), { level: 9 });
  const png = Buffer.concat([crop.subarray(0, 41), packed, crop.subarray(-16)]);
  png.writeUInt32BE(packed.length, 33);
  png.writeUInt32BE(crc32(png.subarray(37, -16)), png.length - 16);
  return png;
}

test("ticket OCR sends only the opted-in crop, charges once and removes the temporary job", { timeout: 60_000 }, async t => {
  t.mock.method(globalThis, "fetch", async () => { throw new Error("No network access in OCR tests."); });
  const databaseUrl = process.env.DATABASE_URL!;
  const admin = new Pool({ connectionString: databaseUrl });
  const schema = "ticket_test_" + randomUUID().replaceAll("-", "");
  let stop = new AbortController();
  const release = Promise.withResolvers<void>();
  let db: Pool | undefined;
  let worker: Promise<void> | undefined;
  try {
    await admin.query(`CREATE SCHEMA "${schema}"`);
    const isolated = new URL(databaseUrl);
    isolated.searchParams.set("options", "-csearch_path=" + schema);
    process.env.DATABASE_URL = isolated.href;
    const { pool, migrate } = await import("@salarivo/database");
    db = pool;
    await migrate();
    const { submitTicketCrop } = await import("../../src/telegram-ticket-ocr.ts");
    const { loadOcrConfig } = await import(new URL("../../../worker-documents/src/environment.ts", import.meta.url).href);
    const { startTicketOcr } = await import(new URL("../../../worker-documents/src/telegram-ticket-ocr.ts", import.meta.url).href);
    const config = loadOcrConfig({ OCR_ENABLED: "true", OCR_PROVIDER: "zai", ZAI_API_KEY: "synthetic.key", ZAI_OCR_MAX_RETRIES: "0" });
    const owner = randomUUID();
    const secret = randomBytes(32).toString("base64url");
    const binding = createHash("sha256").update(secret).digest();
    const box = protectToken("712345678:" + randomBytes(26).toString("base64url"), secret, owner);
    const job = { owner, binding, box };
    const crop = await syntheticCrop();
    await pool.query("INSERT INTO users(id,email) VALUES ($1,$2)", [owner, owner + "@example.test"]);
    await pool.query("INSERT INTO auth_accounts(id,user_id,provider,provider_account_id) VALUES($1,$2,'GOOGLE',$3)", [randomUUID(), owner, owner]);
    await pool.query(`INSERT INTO legal_acknowledgements(user_id,document_version_id)
      SELECT $1,id FROM (SELECT DISTINCT ON(document_type) id FROM legal_document_versions
        WHERE locale='es-AR' AND effective_at<=now() AND published_at<=now()
        ORDER BY document_type,effective_at DESC,published_at DESC) versions`, [owner]);
    await pool.query(`INSERT INTO finance_telegram(user_id,bot_id,username,secret_hash,chat_hash,linked_at,
      phone_required,phone_hash,phone_verified_at,photo_token)
      VALUES ($1,712345678,'qa_ticket_bot',$2,$3,now(),true,$4,now(),$5)`, [owner, binding, randomBytes(32), randomBytes(32), box]);
    const submitted: Request[] = [];
    const fakeProvider: typeof fetch = async (url, init) => {
      submitted.push(new Request(url, init));
      await release.promise;
      return Response.json({ id: "synthetic", model: "glm-ocr", md_results: "123,45",
        usage: { prompt_tokens: 100, completion_tokens: 100, total_tokens: 200 } });
    };
    // Make the gap between offering the job and publishing the public key visible
    // across two polling intervals, as with an API and worker on separate hosts.
    await pool.query(`CREATE FUNCTION slow_offer() RETURNS trigger LANGUAGE plpgsql AS $$
      BEGIN PERFORM pg_sleep(0.55); RETURN NEW; END $$;
      CREATE TRIGGER slow_offer BEFORE UPDATE OF public_key ON telegram_ticket_ocr
      FOR EACH ROW WHEN (NEW.public_key IS NOT NULL) EXECUTE FUNCTION slow_offer()`);
    worker = startTicketOcr(config, stop.signal, fakeProvider);
    const enable = (value: boolean) => pool.query("UPDATE finance_telegram SET ticket_ai=$2 WHERE user_id=$1", [owner, value]);
    const noPayloads = async () => assert.equal((await pool.query("SELECT 1 FROM telegram_ticket_ocr")).rowCount, 0);
    assert.equal(await submitTicketCrop(job, crop), null);
    await enable(true);
    assert.equal(await submitTicketCrop({ ...job, owner: randomUUID() }, crop), null);
    assert.equal(await submitTicketCrop({ ...job, binding: randomBytes(32) }, crop), null);
    assert.equal(await submitTicketCrop({ ...job, box: randomBytes(box.length) }, crop), null);
    assert.equal(await submitTicketCrop(job, Buffer.alloc(65537)), null);
    const small = compactCrop(crop);
    assert.ok(small.length < 1024);
    assert.equal(await submitTicketCrop(job, small), null);
    const wrongSize = Buffer.from(crop);
    wrongSize.writeUInt32BE(35, 16);
    assert.equal(await submitTicketCrop(job, wrongSize), null);
    assert.equal(await submitTicketCrop(job, Buffer.concat([crop, Buffer.from("metadata")])), null);
    await pool.query("UPDATE finance_telegram SET phone_verified_at=now()-interval '31 days' WHERE user_id=$1", [owner]);
    assert.equal(await submitTicketCrop(job, crop), null);
    await pool.query("UPDATE finance_telegram SET phone_verified_at=now() WHERE user_id=$1", [owner]);
    await noPayloads();
    assert.equal(submitted.length, 0);

    const first = submitTicketCrop(job, crop);
    let ticketId: string;
    try {
      await Promise.race([
        t.waitFor(() => assert.equal(submitted.length, 1), { timeout: 12_000 }),
        first.then(() => { throw new Error("The API returned before OCR completed."); }),
      ]);
      const request = submitted[0]!;
      assert.equal(request.url, "https://api.z.ai/api/paas/v4/layout_parsing");
      assert.equal(request.method, "POST");
      const body = await request.json();
      assert.match(body.request_id, /^sal_[a-f0-9-]{36}$/);
      assert.deepEqual(body, { model: "glm-ocr", file: "data:image/png;base64," + crop.toString("base64"),
        request_id: body.request_id, return_crop_images: false, need_layout_visualization: false });
      const pending = await pool.query(`SELECT ticket.id, u.request_id, u.status, ticket.payload, ticket.wrapped_key
        FROM telegram_ticket_ocr ticket JOIN ocr_provider_usage u ON u.ticket_id=ticket.id
        WHERE ticket.user_id=$1 AND ticket.status='processing'`, [owner]);
      assert.equal(pending.rowCount, 1);
      ticketId = pending.rows[0].id;
      assert.equal(pending.rows[0].status, "RESERVED");
      assert.equal(pending.rows[0].request_id, body.request_id);
      assert.equal(pending.rows[0].payload, null);
      assert.equal(pending.rows[0].wrapped_key, null);
      assert.equal(await submitTicketCrop(job, crop), null);
      assert.equal(submitted.length, 1);
    } finally {
      release.resolve();
    }
    assert.equal(await first, "123,45");
    await noPayloads();
    await enable(false);
    assert.equal(await submitTicketCrop(job, crop), null);
    stop.abort();
    await worker;
    stop = new AbortController();
    worker = startTicketOcr({ ...config, enabled: false, provider: "disabled", apiKey: null }, stop.signal, fakeProvider);
    await enable(true);
    assert.equal(await submitTicketCrop(job, crop), null);
    assert.equal(submitted.length, 1);
    await noPayloads();
    const usage = await pool.query(`SELECT user_id, ticket_id, document_id, processing_job_id, extraction_run_id, trigger_reason,
      status, provider, model, total_tokens::int, accounted_cost_usd::text FROM ocr_provider_usage`);
    assert.equal(usage.rowCount, 1);
    assert.deepEqual(usage.rows[0], {
      user_id: owner, ticket_id: ticketId, document_id: null, processing_job_id: null, extraction_run_id: null,
      trigger_reason: "TELEGRAM_TICKET", status: "SUCCEEDED", provider: "zai", model: "glm-ocr",
      total_tokens: 200, accounted_cost_usd: "0.00000600",
    });
    for (const table of ["documents", "processing_jobs", "extraction_runs", "finance_records"]) {
      assert.equal((await pool.query("SELECT 1 FROM " + table)).rowCount, 0);
    }
  } finally {
    release.resolve();
    stop.abort();
    try { await worker; } finally {
      await db?.end();
      process.env.DATABASE_URL = databaseUrl;
      assert.match(schema, /^ticket_test_[a-f0-9]{32}$/);
      await admin.query(`DROP SCHEMA IF EXISTS "${schema}" CASCADE`);
      await admin.end();
    }
  }
});
