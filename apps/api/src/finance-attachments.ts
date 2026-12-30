import { randomUUID } from "node:crypto";
import { withTransaction, type PoolClient } from "@salarivo/database";
import type { FastifyInstance, FastifyRequest } from "fastify";
import type { ApiConfig } from "./config.ts";
import { financeOwnerGuard, saveBook } from "./finance-routes.ts";
import type { FinanceCommand } from "./finance-validation.ts";
import { lockR2UploadCapacity } from "./r2-capacity.ts";
import { lockValidStepUpSession } from "./session-assurance.ts";
import { waitForR2WriteWindow, type Storage } from "./storage.ts";

type Options = {
  config: ApiConfig;
  storage: Storage;
  requireAuth(request: FastifyRequest): Promise<void>;
  ApiError: new (status: number, code: string, message: string) => Error;
  checkCapacity(client: PoolClient, owner: string, count: number, bytes: number): Promise<void>;
  audit(client: PoolClient, owner: string, action: string, type: string, id: string): Promise<void>;
};
type Targets = { movementIds: string[]; paymentIds: string[]; leaseIds?: string[] };
type AttachmentBody = Targets & { kind: string; size: number; mimeType: "application/pdf"; readText?: boolean };
type ById = { Params: { id: string } };

const maxTargets = 300;
const url = "/api/v1/finance/attachments";
const uuid = { type: "string", format: "uuid" };
const params = { type: "object", required: ["id"], properties: { id: uuid }, additionalProperties: false };
const ids = { type: "array", items: uuid, maxItems: maxTargets, uniqueItems: true };
const targets = {
  type: "object", additionalProperties: false, required: ["movementIds", "paymentIds"],
  properties: { movementIds: ids, paymentIds: ids, leaseIds: ids },
};

export type ReceiptStorage = Pick<Options, "config" | "storage" | "audit" | "checkCapacity">;
export type PaymentProof = {
  revision: number;
  payments: { id: string; movementId: string }[];
  command?: FinanceCommand;
};

export async function paymentsWithReceipt(client: PoolClient, owner: string, paymentIds: string[]) {
  const existing = await client.query<{ id: string }>(`SELECT DISTINCT p.id
    FROM finance_attachments a CROSS JOIN LATERAL unnest(a.payment_ids) AS p(id)
    WHERE a.user_id=$1 AND a.kind='receipt' AND a.status IN ('PENDING','READY')
      AND a.payment_ids && $2::uuid[] AND p.id=ANY($2::uuid[])`, [owner, paymentIds]);
  return new Set(existing.rows.map(row => row.id));
}

// Called only by the background queue after an authenticated confirmation.
// An OPEN reservation survives a process crash so both keys can be reclaimed.
export async function savePaymentProof(options: ReceiptStorage, owner: string, proof: PaymentProof, pdf: Buffer,
  authorized: (client: PoolClient) => Promise<boolean>) {
  const { storage, config, checkCapacity, audit } = options;
  const id = randomUUID(), incoming = `incoming/${randomUUID()}.pdf`, canonical = storage.canonicalKey(id);
  const paymentIds = proof.payments.map(p => p.id);
  const movementIds = [...new Set(proof.payments.map(p => p.movementId))];
  if (!paymentIds.length || paymentIds.length > maxTargets || !pdf.length || pdf.length > config.maxFileBytes) {
    throw new Error("INVALID_PAYMENT_PROOF");
  }
  const checkRevision = async (client: PoolClient) => {
    if (!await authorized(client)) throw new Error("REVOKED_PHOTO");
    const book = await client.query("SELECT 1 FROM finance_books WHERE user_id=$1 AND revision=$2 FOR UPDATE",
      [owner, proof.revision]);
    if (!book.rowCount || (await paymentsWithReceipt(client, owner, paymentIds)).size) throw new Error("STALE_PAYMENT");
  };
  await withTransaction(async client => {
    await checkRevision(client);
    await client.query("SELECT id FROM users WHERE id=$1 FOR UPDATE", [owner]);
    await checkCapacity(client, owner, 1, pdf.length);
    if (config.storageProvider === "r2" && !await lockR2UploadCapacity(client, pdf.length)) throw new Error("RECEIPT_CAPACITY");
    await client.query(`INSERT INTO finance_attachments
      (id,user_id,movement_ids,payment_ids,kind,size_bytes,incoming_key,object_key,expires_at)
      VALUES ($1,$2,$3,$4,'receipt',$5,$6,$7,now()+$8 * interval '1 second')`,
      [id, owner, movementIds, paymentIds, pdf.length, incoming, canonical, config.uploadTtlSeconds]);
  });
  try {
    // Never keep the book locked over the object store round trips.
    await withTransaction(async client => {
      const locked = await client.query(`SELECT 1 FROM finance_attachments WHERE id=$1 AND user_id=$2
        AND status='OPEN' AND expires_at>now() FOR UPDATE`, [id, owner]);
      if (!locked.rowCount) throw new Error("EXPIRED_RECEIPT");
      await storage.putReceipt(id, incoming, pdf);
      const etag = await storage.inspectUpload(id, incoming, pdf.length);
      await storage.makeCanonical(id, incoming, canonical, etag, pdf.length);
    });
    await withTransaction(async client => {
      await checkRevision(client);
      if (proof.command && !await saveBook(client, owner, proof.command, false)) throw new Error("STALE_PAYMENT");
      const linked = await client.query(`SELECT 1 FROM unnest($2::uuid[], $3::uuid[]) AS target(payment, movement)
        JOIN finance_records p ON p.user_id=$1 AND p.current_version AND p.collection='payments' AND p.id=target.payment
        JOIN finance_records m ON m.user_id=p.user_id AND m.current_version AND m.collection='movements' AND m.id=target.movement
        WHERE m.id::text=p.payload->>'movementId' AND p.payload->>'reversed' IS DISTINCT FROM 'true'
          AND m.payload->>'kind' IN ('expense','loan','statement')`,
        [owner, paymentIds, proof.payments.map(p => p.movementId)]);
      if (linked.rowCount !== paymentIds.length) throw new Error("INVALID_RECEIPT_TARGET");
      const queued = await client.query(`UPDATE finance_attachments SET status='PENDING', available_at=now()
        WHERE id=$1 AND user_id=$2 AND status='OPEN' AND expires_at>now()`, [id, owner]);
      if (!queued.rowCount) throw new Error("EXPIRED_RECEIPT");
      await audit(client, owner, "UPLOAD_CONFIRMED", "FINANCE_ATTACHMENT", id);
    });
  } catch (error) {
    await withTransaction(client => client.query(`UPDATE finance_attachments SET status='DELETED'
      WHERE id=$1 AND user_id=$2 AND status='OPEN'`, [id, owner]));
    throw error;
  }
}

export function registerFinanceAttachments(app: FastifyInstance, options: Options) {
  const { config, storage, ApiError, audit, checkCapacity } = options;
  const preHandler = financeOwnerGuard(options);
  const isR2 = config.storageProvider === "r2";
  const missing = () => new ApiError(404, "NOT_FOUND", "No se encontró el registro o adjunto.");
  const expired = () => new ApiError(409, "UPLOAD_SESSION_EXPIRED", "La autorización de carga venció.");
  const unavailable = () => new ApiError(503, "STORAGE_UNAVAILABLE", "El almacenamiento no está disponible temporalmente.");
  const capacity = () => new ApiError(503, "R2_STORAGE_CAPACITY_EXCEEDED", "El almacenamiento no tiene capacidad disponible temporalmente.");

  async function requireTargets(client: PoolClient, owner: string, { movementIds, paymentIds, leaseIds = [] }: Targets) {
    const count = movementIds.length + paymentIds.length + leaseIds.length;
    if (!count) throw new ApiError(400, "TARGET_REQUIRED", "Elegí al menos un movimiento o pago.");
    const owned = await client.query(
      `SELECT 1 FROM finance_records
        WHERE user_id = $1 AND current_version
          AND ((collection = 'movements' AND id = ANY($2::uuid[]))
            OR (collection = 'payments' AND id = ANY($3::uuid[]))
            OR (collection = 'leases' AND id = ANY($4::uuid[])))`,
      [owner, movementIds, paymentIds, leaseIds],
    );
    if (owned.rowCount !== count) throw missing();
  }

  async function requireFreshSession(client: PoolClient, request: FastifyRequest) {
    if (!await lockValidStepUpSession(client, request.authSessionHash!, request.authUser!.id)) {
      throw new ApiError(403, "STEP_UP_REQUIRED", "Confirmá tu identidad para continuar.");
    }
  }

  app.post<{ Body: Targets }>(url + "/list", { preHandler, schema: { body: targets } }, async request => {
    const owner = request.authUser!.id;
    return withTransaction(async client => {
      await requireTargets(client, owner, request.body);
      const files = await client.query(
        `SELECT id, movement_ids AS "movementIds", payment_ids AS "paymentIds", lease_ids AS "leaseIds", kind,
                EXISTS(SELECT 1 FROM finance_attachment_suggestions s
                         WHERE s.attachment_id = f.id AND s.expires_at > now()) AS "textAvailable",
                size_bytes::int AS size, created_at AS "createdAt", lower(status) AS status
           FROM finance_attachments f
          WHERE user_id = $1 AND status IN ('PENDING','READY','REJECTED')
            AND (movement_ids && $2::uuid[] OR payment_ids && $3::uuid[] OR lease_ids && $4::uuid[])
          ORDER BY created_at DESC, id`,
        [owner, request.body.movementIds, request.body.paymentIds, request.body.leaseIds ?? []],
      );
      return { data: { attachments: files.rows, maxBytes: config.maxFileBytes, maxTargets } };
    });
  });

  app.post<{ Body: AttachmentBody }>(url, {
    preHandler, config: { rateLimit: { max: 20, timeWindow: "1 minute" } },
    schema: { body: {
      ...targets, required: [...targets.required, "size", "kind", "mimeType"],
      properties: { ...targets.properties,
        kind: { type: "string", enum: ["invoice","receipt","contract","renewal","addendum","statement","guarantee","deposit","other"] },
        readText: { type: "boolean" },
        mimeType: { type: "string", const: "application/pdf" },
        size: { type: "integer", minimum: 1, maximum: config.maxFileBytes },
      },
    } },
  }, async (request, reply) => {
    const owner = request.authUser!.id;
    const { movementIds, paymentIds, size, kind, leaseIds = [], readText = false } = request.body;
    if ((!leaseIds.length && !["invoice", "receipt"].includes(kind))
        || (readText && !["contract", "statement"].includes(kind))) {
      throw new ApiError(400, "INVALID_ATTACHMENT_KIND", "Revisá el tipo de archivo y el contrato asociado.");
    }
    const id = randomUUID();
    const incoming = `incoming/${randomUUID()}.pdf`;
    const expiresAt = new Date(Date.now() + config.uploadTtlSeconds * 1000);
    await withTransaction(async client => {
      const active = await client.query("SELECT 1 FROM users WHERE id = $1 AND status = 'ACTIVE' FOR UPDATE", [owner]);
      if (!active.rowCount) throw missing();
      await requireTargets(client, owner, request.body);
      await checkCapacity(client, owner, 1, size);
      if (isR2 && !await lockR2UploadCapacity(client, size)) throw capacity();
      await client.query(
        `INSERT INTO finance_attachments
           (id, user_id, movement_ids, payment_ids, kind, size_bytes, incoming_key, object_key, expires_at, lease_ids, read_text)
         VALUES ($1,$2,$3,$4,$5,$6,$7,$8,$9,$10,$11)`,
        [id, owner, movementIds, paymentIds, kind, size, incoming, storage.canonicalKey(id), expiresAt, leaseIds, readText],
      );
    });
    // Persist the reservation first. If authorizing fails, the worker will
    // still reclaim both keys after the signing window has closed.
    let marker: string | undefined;
    if (isR2) {
      try {
        marker = await storage.createUploadMarker(id, incoming);
        await waitForR2WriteWindow();
      } catch { throw unavailable(); }
    }
    const result = await withTransaction(async client => {
      const locked = await client.query(
        `UPDATE finance_attachments f SET marker_etag = $3 FROM users u
          WHERE f.id = $1 AND f.user_id = $2 AND f.status = 'OPEN'
            AND u.id = f.user_id AND u.status = 'ACTIVE'`,
        [id, owner, marker ?? null],
      );
      if (!locked.rowCount) throw missing();
      if (isR2 && !await lockR2UploadCapacity(client, 0)) return null;
      const seconds = Math.floor((expiresAt.valueOf() - Date.now()) / 1000);
      if (seconds < 1) throw expired();
      try { return await storage.authorizeUpload(id, incoming, size, seconds, marker); }
      catch { throw unavailable(); }
    });
    if (!result) throw capacity();
    return reply.code(201).send({ data: { id, ...result, expiresAt: expiresAt.toISOString() } });
  });

  app.post<ById>(url + "/:id/complete", { preHandler, schema: { params } }, async request => {
    const owner = request.authUser!.id;
    const { id } = request.params;
    return withTransaction(async client => {
      const locked = await client.query(
        `SELECT f.status, f.incoming_key, f.object_key, f.size_bytes, f.expires_at
           FROM finance_attachments f JOIN users u ON u.id = f.user_id AND u.status = 'ACTIVE'
          WHERE f.id = $1 AND f.user_id = $2 AND f.status <> 'DELETED' FOR UPDATE OF u, f`,
        [id, owner],
      );
      const row = locked.rows[0];
      if (!row) throw missing();
      if (row.status !== "OPEN") return { data: { id, status: row.status.toLowerCase() } };
      if (row.expires_at.valueOf() <= Date.now()) throw expired();
      const size = Number(row.size_bytes);
      let etag: string;
      try { etag = await storage.inspectUpload(id, row.incoming_key, size); }
      catch { throw new ApiError(409, "UPLOAD_OBJECT_MISMATCH", "El archivo recibido no coincide con la autorización."); }
      try { await storage.makeCanonical(id, row.incoming_key, row.object_key, etag, size); }
      catch { throw unavailable(); }
      await client.query(
        "UPDATE finance_attachments SET status = 'PENDING', available_at = now() WHERE id = $1 AND user_id = $2",
        [id, owner],
      );
      await audit(client, owner, "UPLOAD_CONFIRMED", "FINANCE_ATTACHMENT", id);
      return { data: { id, status: "pending" } };
    });
  });

  app.post<ById>(url + "/:id/download", { preHandler, schema: { params } }, async request => {
    const owner = request.authUser!.id;
    return withTransaction(async client => {
      await requireFreshSession(client, request);
      const file = await client.query(
        "SELECT object_key FROM finance_attachments WHERE id = $1 AND user_id = $2 AND status = 'READY' FOR UPDATE",
        [request.params.id, owner],
      );
      if (!file.rowCount) throw missing();
      try { return { data: await storage.authorizeDownload(file.rows[0].object_key, { disposition: "attachment" }) }; }
      catch { throw unavailable(); }
    });
  });

  app.post<ById>(url + "/:id/text", { preHandler, schema: { params } }, async request => {
    return withTransaction(async client => {
      await requireFreshSession(client, request);
      const hints = await client.query(
        `SELECT s.pages, s.partial, s.sha256, s.expires_at AS "expiresAt"
           FROM finance_attachments f JOIN finance_attachment_suggestions s ON s.attachment_id = f.id
          WHERE f.id = $1 AND f.user_id = $2 AND f.read_text AND f.status = 'READY' AND s.expires_at > now()
          FOR SHARE OF f, s`,
        [request.params.id, request.authUser!.id],
      );
      if (!hints.rowCount) throw missing();
      return { data: hints.rows[0] };
    });
  });

  app.delete<ById>(url + "/:id", { preHandler, schema: { params } }, async request => {
    const owner = request.authUser!.id;
    const { id } = request.params;
    return withTransaction(async client => {
      await requireFreshSession(client, request);
      const result = await client.query(
        "UPDATE finance_attachments SET status = 'DELETED' WHERE id = $1 AND user_id = $2 AND status <> 'DELETED'",
        [id, owner],
      );
      if (!result.rowCount) throw missing();
      await audit(client, owner, "DOCUMENT_DELETION_SCHEDULED", "FINANCE_ATTACHMENT", id);
      return { data: { id } };
    });
  });
}
