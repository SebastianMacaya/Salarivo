import { constants, createPublicKey, publicEncrypt, randomBytes, randomUUID } from "node:crypto";
import { setTimeout as sleep } from "node:timers/promises";
import { pool, openTicketBytes, sealTicketBytes, isTicketCrop } from "@salarivo/database";

type Connection = { owner: string; binding: Buffer; box: Buffer };

// Called only by the background reader after local segmentation. The worker
// owns the provider credential, budget and last authorization check.
export async function submitTicketCrop({ owner, binding, box }: Connection, crop: Buffer): Promise<string | null> {
  if (!isTicketCrop(crop)) return null;
  const id = randomUUID();
  const submitted = await pool.query(`INSERT INTO telegram_ticket_ocr(id, user_id, binding)
    SELECT $1,user_id,secret_hash FROM finance_telegram
    WHERE user_id=$2 AND secret_hash=$3 AND photo_token=$4 AND ticket_ai
      AND phone_verified_at > now()-interval '30 days'
    ON CONFLICT DO NOTHING`, [id, owner, binding, box]);
  if (!submitted.rowCount) return null;

  const key = randomBytes(32);
  const started = Date.now();
  let sent = false;
  try {
    while (Date.now() - started < (sent ? 47_000 : 10_000)) {
      await sleep(sent ? 550 : 220);
      const row = (await pool.query(`SELECT status,public_key,CASE WHEN status='done' THEN payload END AS result
        FROM telegram_ticket_ocr WHERE id=$1 AND user_id=$2 AND binding=$3 AND expires_at>now()`,
        [id, owner, binding])).rows[0];
      if (!row || row.status === "failed") return null;
      if (!sent && row.status === "offered" && row.public_key) {
        const publicKey = createPublicKey({ key: row.public_key, type: "spki", format: "der" });
        if (publicKey.asymmetricKeyType !== "rsa" || publicKey.asymmetricKeyDetails?.modulusLength !== 2048) return null;
        const wrapped = publicEncrypt({ key: publicKey, padding: constants.RSA_PKCS1_OAEP_PADDING, oaepHash: "sha256" }, key);
        const posted = await pool.query(`UPDATE telegram_ticket_ocr SET status='ready', wrapped_key=$3, payload=$4
          WHERE id=$1 AND user_id=$2 AND status='offered' AND expires_at>now()`,
          [id, owner, wrapped, sealTicketBytes(crop, key, id, "crop")]);
        if (!posted.rowCount) return null;
        sent = true;
      } else if (sent && row.status === "done") {
        return openTicketBytes(row.result, key, id, "result").toString("utf8");
      }
    }
    return null;
  } finally {
    key.fill(0);
    await pool.query("DELETE FROM telegram_ticket_ocr WHERE id=$1 AND user_id=$2", [id, owner]);
  }
}
