import assert from 'node:assert/strict';
import { execFileSync } from 'node:child_process';
import test from 'node:test';
import { randomUUID } from 'node:crypto';
import { CreateBucketCommand, DeleteBucketCommand, DeleteObjectCommand, PutObjectCommand, S3Client } from '@aws-sdk/client-s3';
import { Pool } from 'pg';
import { economicCandidates } from '../src/finance-candidates.ts';

function pdf(text = 'BT /F1 12 Tf 45 700 Td (Factura de prueba) Tj ET\n', image?: Buffer) {
  const resource = image ? '/XObject << /Scan 5 0 R >>' : '/Font << /F1 5 0 R >>';
  const parts = [
    '<< /Type /Catalog /Pages 2 0 R >>',
    '<< /Type /Pages /Kids [3 0 R] /Count 1 >>',
    `<< /Type /Page /Parent 2 0 R /MediaBox [0 0 612 792] /Resources << ${resource} >> /Contents 4 0 R >>`,
    `<< /Length ${text.length} >>\nstream\n${text}endstream`,
    image ? `<< /Type /XObject /Subtype /Image /Width 1224 /Height 1584 /ColorSpace /DeviceRGB /BitsPerComponent 8 /Filter /DCTDecode /Length ${image.length} >>\nstream\n${image.toString('latin1')}\nendstream`
      : '<< /Type /Font /Subtype /Type1 /BaseFont /Helvetica >>',
  ];
  let file = '%PDF-1.4\n';
  let xref = 'xref\n0 6\n0000000000 65535 f \n';
  for (const [i, value] of parts.entries()) {
    xref += String(file.length).padStart(10, '0') + ' 00000 n \n';
    file += `${i + 1} 0 obj\n${value}\nendobj\n`;
  }
  return Buffer.from(file + xref + 'trailer\n<< /Root 1 0 R /Size 6 >>\nstartxref\n' + file.length + '\n%%EOF\n', 'latin1');
}

function scannedStatement() {
  const original = pdf('BT /F1 36 Tf 48 680 Td (Liquidacion de prueba) Tj 0 -60 Td (Total 285,40) Tj ET\n');
  const image = execFileSync('pdftoppm', ['-r', '144', '-singlefile', '-jpeg', '-'], { input: original });
  const scan = pdf('q 612 0 0 792 0 0 cm /Scan Do Q\n', image);
  // This fixture can only yield candidates if local OCR actually runs.
  assert.equal(execFileSync('pdftotext', ['-', '-'], { input: scan }).toString().trim(), '');
  return scan;
}

// Requires the worker's PDF tools plus isolated local PostgreSQL, MinIO and clamd.
test('finance evidence is validated before release without payroll processing', {
  skip: process.env.SALARIVO_TEST_FINANCE_PDF !== '1',
}, async () => {
  assert.equal(process.env.APP_ENV, 'test');
  const url = new URL(process.env.DATABASE_URL!);
  assert.ok(['postgres', 'localhost', '127.0.0.1'].includes(url.hostname));
  const admin = new Pool({ connectionString: url.href });
  const schema = 'proof_' + randomUUID().replaceAll('-', '');
  await admin.query(`CREATE SCHEMA "${schema}"`);
  url.searchParams.set('options', '-csearch_path=' + schema);
  process.env.DATABASE_URL = url.href;
  const { pool, migrate } = await import('@salarivo/database');
  const { processFinanceAttachment, loadConfig } = await import('../src/index.ts');
  const config = { ...loadConfig(), storageBucket: 'test-' + randomUUID() };
  assert.ok(['minio', 'localhost', '127.0.0.1'].includes(new URL(config.storageEndpoint).hostname));
  const s3 = new S3Client({
    credentials: { accessKeyId: config.storageAccessKey, secretAccessKey: config.storageSecretKey },
    endpoint: config.storageEndpoint, forcePathStyle: true, region: config.storageRegion,
  });
  const Bucket = config.storageBucket;
  const owner = randomUUID();
  const keys: string[] = [];
  let bucketReady = false;
  try {
    await migrate();
    await s3.send(new CreateBucketCommand({ Bucket }));
    bucketReady = true;
    await pool.query('INSERT INTO users(id,email) VALUES ($1,$2)', [owner, owner + '@example.test']);
    await pool.query('INSERT INTO finance_books(user_id) VALUES ($1)', [owner]);
    for (const [file, kind, readText, expected, candidate] of [
      [pdf(), 'statement', true, 'READY', /^(Factura de prueba)$/],
      [scannedStatement(), 'statement', true, 'READY', /Total\s+285[,.]40/i],
      [pdf(), 'contract', false, 'READY', null],
      // Even an invalid opt-in in a stored invoice must not trigger a read.
      [pdf(), 'invoice', true, 'READY', null],
      [Buffer.from('not pdf'), 'statement', true, 'REJECTED', null],
    ] as const) {
      const id = randomUUID();
      const Key = 'documents/' + randomUUID() + '.pdf';
      keys.push(Key);
      await s3.send(new PutObjectCommand({ Bucket, Key, Body: file, ContentType: 'application/pdf' }));
      await pool.query(
        `INSERT INTO finance_attachments
          (id, user_id, movement_ids, payment_ids, lease_ids, kind, size_bytes, incoming_key, object_key, expires_at, status, read_text)
         VALUES ($1, $2, '{}', '{}', ARRAY[gen_random_uuid()], $6, $3, $4, $5, now(), 'PENDING', $7)`,
        [id, owner, file.length, 'incoming/' + id, Key, kind, readText],
      );
      assert.equal(await processFinanceAttachment(s3, config), owner);
      const result = await pool.query('SELECT status, execution_owner FROM finance_attachments WHERE id = $1', [id]);
      assert.deepEqual(result.rows, [{ status: expected, execution_owner: null }]);
      const hints = await pool.query('SELECT pages,partial FROM finance_attachment_suggestions WHERE attachment_id = $1', [id]);
      if (candidate) {
        assert.equal(hints.rows.length, 1);
        assert.equal(hints.rows[0].partial, false);
        assert.equal(hints.rows[0].pages.length, 1);
        assert.match(hints.rows[0].pages[0], candidate);
      } else assert.deepEqual(hints.rows, []);
    }
    assert.equal((await pool.query('SELECT 1 FROM documents')).rowCount, 0);
    assert.equal((await pool.query('SELECT 1 FROM processing_jobs')).rowCount, 0);
  } finally {
    try {
      for (const Key of keys) await s3.send(new DeleteObjectCommand({ Bucket, Key }));
      if (bucketReady) await s3.send(new DeleteBucketCommand({ Bucket }));
    } finally {
      s3.destroy();
      await pool.end();
      await admin.query(`DROP SCHEMA "${schema}" CASCADE`);
      await admin.end();
    }
  }
});

test('financial hints preserve page positions and discard identity fields and unrelated content', () => {
  const lines = ['DNI de locación', 'Alquiler test@example.test', 'Agua CBU de prueba',
    'Impuesto municipal 12345678901', 'Canon ' + 'a'.repeat(512), 'Texto sin interés'];
  assert.deepEqual(economicCandidates([lines.join('\n'), 'Expensas 12,34\r\nAgua $3,21\n', '']),
    ['', 'Expensas 12,34\nAgua $3,21', '']);
});
