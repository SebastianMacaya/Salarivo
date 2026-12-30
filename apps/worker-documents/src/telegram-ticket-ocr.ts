import { constants, generateKeyPair, privateDecrypt, type KeyObject } from 'node:crypto';
import { promisify } from 'node:util';
import { setTimeout as sleep } from 'node:timers/promises';
import { isTicketCrop, openTicketBytes, pool, sealTicketBytes } from '@salarivo/database';
import { type OCRConfig } from './ocr-provider.ts';
import { runTicketOcr } from './ocr-usage.ts';
import { ZaiGlmOcrProvider } from './zai-ocr-provider.ts';

const keyPair = promisify(generateKeyPair);

async function fail(id: string) {
  await pool.query(`UPDATE telegram_ticket_ocr SET status='failed', payload=NULL, wrapped_key=NULL, public_key=NULL
    WHERE id=$1 AND status <> 'done'`, [id]);
}

async function readOne(id: string, privateKey: KeyObject, config: OCRConfig, provider: ZaiGlmOcrProvider, signal: AbortSignal) {
  // Read the encrypted crop exactly once. A crashed attempt cannot become a second paid call.
  for (let i = 0; i < 15; i++) {
    await sleep(200, undefined, { signal });
    const row = (await pool.query(`WITH candidate AS (
        SELECT id,user_id,payload,wrapped_key FROM telegram_ticket_ocr
        WHERE id=$1 AND status='ready' AND expires_at>now() FOR UPDATE
      ) UPDATE telegram_ticket_ocr AS t SET status='processing',payload=NULL,wrapped_key=NULL,public_key=NULL
      FROM candidate c WHERE t.id=c.id RETURNING c.user_id,c.payload,c.wrapped_key`, [id])).rows[0];
    if (!row) continue;
    const key = privateDecrypt({ key: privateKey, padding: constants.RSA_PKCS1_OAEP_PADDING, oaepHash: 'sha256' }, row.wrapped_key);
    try {
      const crop = openTicketBytes(row.payload, key, id, 'crop');
      if (!isTicketCrop(crop)) return fail(id);
      try {
        const result = await runTicketOcr({ ticketId: id, userId: row.user_id, provider, config },
          requestId => provider.extract({ bytes: crop, mimeType: 'image/png', pageCount: 1 }, { requestId, signal }));
        const text = result.text.trim();
        if (!text || text.length > 48) return fail(id);
        await pool.query(`UPDATE telegram_ticket_ocr SET status='done',payload=$3
          WHERE id=$1 AND user_id=$2 AND status='processing' AND expires_at>now()`,
          [id, row.user_id, sealTicketBytes(Buffer.from(text), key, id, 'result')]);
      } finally { crop.fill(0); }
    } finally { key.fill(0); }
    return;
  }
  await fail(id);
}

export async function startTicketOcr(ocr: OCRConfig, signal: AbortSignal, fetchImpl: typeof fetch = fetch) {
  // A ticket waits for one bounded attempt, never a second provider or a new budget.
  const config = { ...ocr, maxRetries: 0, timeoutMs: Math.min(ocr.timeoutMs, 30_000) };
  const provider = new ZaiGlmOcrProvider(config, { fetchImpl });
  let cleanupAt = 0;
  while (!signal.aborted) {
    let job: string | undefined;
    try {
      if (Date.now() >= cleanupAt) {
        await pool.query('DELETE FROM telegram_ticket_ocr WHERE expires_at <= now()');
        cleanupAt = Date.now() + 30_000;
      }
      const selected = await pool.query(`UPDATE telegram_ticket_ocr SET status=$1
        WHERE id=(SELECT id FROM telegram_ticket_ocr WHERE status='waiting' AND expires_at>now()
          ORDER BY created_at LIMIT 1 FOR UPDATE SKIP LOCKED) RETURNING id`,
        [provider.isEnabled() ? 'offered' : 'failed']);
      job = selected.rows[0]?.id;
      if (job && provider.isEnabled()) {
        const { publicKey, privateKey } = await keyPair('rsa', { modulusLength: 2048 });
        await pool.query("UPDATE telegram_ticket_ocr SET public_key=$2 WHERE id=$1 AND status='offered'",
          [job, publicKey.export({ type: 'spki', format: 'der' })]);
        await readOne(job, privateKey, config, provider, signal);
      }
    } catch {
      if (job) await fail(job).catch(() => {});
      if (!signal.aborted) process.stderr.write('{"event":"ticket_ocr_failed"}\n');
    }
    await sleep(job ? 100 : 2500, undefined, { signal }).catch(() => {});
  }
}
