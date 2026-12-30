import { createHash } from "node:crypto";
import { pool, withTransaction, type PoolClient } from "@salarivo/database";
import { ECONOMIC_SERIES_CODES } from "@salarivo/economic-data";
import { emptyFinance, type FinanceData, type FinanceRecords } from "@salarivo/finance";
import type { FastifyInstance, FastifyRequest } from "fastify";
import { applyChanges, collectionCount, FinanceError, parseCommand, type FinanceCommand } from "./finance-validation.ts";
import { publicBlueQuote, publicLeaseIndex } from "./finance-quote.ts";

type Options = {
  requireAuth(request: FastifyRequest): Promise<void>;
  ApiError: new (status: number, code: string, message: string) => Error;
};

const recordSql = `SELECT collection, revision, payload, id, document_id, created_at, updated_at
  FROM finance_records WHERE user_id = $1`;

function unpack(record: Record<string, unknown>) {
  return {
    ...(record.payload as object), id: record.id as string,
    ...(record.document_id ? { documentId: record.document_id as string } : {}),
    createdAt: (record.created_at as Date).toISOString(), updatedAt: (record.updated_at as Date).toISOString(),
  };
}

async function loadBook(client: PoolClient, userId: string, revision: number, includeContext = true) {
  const data = emptyFinance();
  data.revision = revision;
  const rows = await client.query(recordSql + " AND current_version ORDER BY created_at, id", [userId]);
  for (const row of rows.rows) {
    const list: { id: string }[] = data[row.collection as keyof FinanceRecords];
    list.push(unpack(row));
  }
  if (!includeContext) return data;
  // Follow the current promoted run. Never copy payroll contents into the book.
  data.receipts = (await client.query<FinanceData["receipts"][number]>(`
    SELECT d.id AS "documentId", to_char(s.payroll_period,'YYYY-MM') AS period,
           s.currency_code AS currency, s.net_amount::text AS net, s.gross_amount::text AS gross,
           to_char(s.payment_date,'YYYY-MM-DD') AS date, s.settlement_type AS type
      FROM documents d
      JOIN payroll_settlements s ON s.user_id = d.user_id AND s.document_id = d.id
        AND s.extraction_run_id = d.active_extraction_run_id
     WHERE d.user_id = $1 AND d.deleted_at IS NULL AND d.security_status = 'CLEAN'
       AND d.processing_status = 'COMPLETED' AND d.document_type = 'PAYROLL'
       AND s.currency_code IN ('ARS','USD') AND s.payroll_period IS NOT NULL
     ORDER BY s.payroll_period DESC, d.id`, [userId])).rows;
  data.quotes = (await client.query<FinanceData["quotes"][number]>(`
    SELECT CASE WHEN series.code = $1 THEN 'fx' ELSE 'ipc' END AS type,
           to_char(obs.observation_date,'YYYY-MM-DD') AS date, obs.value::text AS value,
           series.name AS source, obs.fetched_at AS "queriedAt", obs.source_updated_at AS "publishedAt"
      FROM economic_series series
      JOIN LATERAL (
        SELECT DISTINCT ON (observation_date) observation_date, value, fetched_at, source_updated_at
          FROM economic_observations
         WHERE series_id = series.id AND observation_date <= (now() AT TIME ZONE 'America/Argentina/Buenos_Aires')::date
         ORDER BY observation_date DESC, revision DESC LIMIT 120
      ) obs ON true
     WHERE series.code IN ($1,$2) AND series.status = 'ACTIVE'
     ORDER BY obs.observation_date DESC`,
    [ECONOMIC_SERIES_CODES.AR_REFERENCE_USD_ARS, ECONOMIC_SERIES_CODES.AR_GENERAL_PRICE_INDEX])).rows;
  return data;
}

// Both entry points share the revision lock, retry check and complete book validation.
// The Telegram writer only creates manual expenses and never loads the payroll context.
export async function saveBook(client: PoolClient, owner: string, command: FinanceCommand, includeContext: boolean) {
  const fingerprint = createHash("sha256").update(JSON.stringify(command)).digest("hex");
  await client.query("INSERT INTO finance_books(user_id) VALUES ($1) ON CONFLICT DO NOTHING", [owner]);
  const book = await client.query("SELECT revision FROM finance_books WHERE user_id = $1 FOR UPDATE", [owner]);
  const revision: number = book.rows[0].revision;
  const retry = await client.query("SELECT fingerprint FROM finance_changes WHERE user_id = $1 AND request_id = $2",
    [owner, command.requestId]);
  if (retry.rowCount && retry.rows[0].fingerprint === fingerprint) return loadBook(client, owner, revision, includeContext);
  if (retry.rowCount || command.revision !== revision) return null;
  const data = await loadBook(client, owner, revision, includeContext);
  const records = applyChanges(data, command.changes, new Date().toISOString());
  data.revision++;
  await client.query(`INSERT INTO finance_changes(user_id, request_id, revision, fingerprint)
    VALUES ($1,$2,$3,$4)`, [owner, command.requestId, data.revision, fingerprint]);
  await client.query(`UPDATE finance_records SET current_version = false
    WHERE user_id = $1 AND current_version AND id = ANY($2::uuid[])`, [owner, records.map(r => r.row.id)]);
  const values = records.map(({ collection, row }) => {
    const { id, createdAt, updatedAt, documentId, ...payload } = row as typeof row & { documentId?: string };
    if (Buffer.byteLength(JSON.stringify(payload)) > 24000) throw new FinanceError("El registro es demasiado extenso.");
    return { id, collection, payload, created_at: createdAt, updated_at: updatedAt, document_id: documentId };
  });
  await client.query(`INSERT INTO finance_records(user_id, id, revision, collection, payload, created_at, updated_at, document_id)
    SELECT $1, item.id, $2, item.collection, item.payload, item.created_at, item.updated_at, item.document_id
      FROM jsonb_to_recordset($3::jsonb) AS item(id uuid, collection text, payload jsonb,
        created_at timestamptz, updated_at timestamptz, document_id uuid)`, [owner, data.revision, JSON.stringify(values)]);
  await client.query("UPDATE finance_books SET revision = $2 WHERE user_id = $1", [owner, data.revision]);
  return data;
}

export function financeOwnerGuard({ requireAuth, ApiError }: Options) {
  return async function requireBookOwner(request: FastifyRequest) {
    await requireAuth(request);
    // The session authorizes access. A second tab may have changed that
    // session since the user opened the form or selected a private file.
    if (request.headers["x-finance-owner"] !== request.authUser!.id) {
      throw new ApiError(409, "FINANCE_SESSION_CHANGED", "La sesión cambió. Recargá la página antes de continuar.");
    }
  };
}

export function registerFinanceRoutes(app: FastifyInstance, { requireAuth, ApiError }: Options) {
  const url = "/api/v1/finance";
  const requireBookOwner = financeOwnerGuard({ requireAuth, ApiError });
  const blue = publicBlueQuote();
  const leaseIndex = publicLeaseIndex();
  app.get(url + "/quotes/icl", { preHandler: requireBookOwner, config: {rateLimit: {max:10,timeWindow:"1 minute"}} },
    async () => ({data:await leaseIndex()}));
  app.get(url + "/quotes/blue", { preHandler: requireAuth, config: { rateLimit: { max: 10, timeWindow: "1 minute" } } },
    async () => {
      try { return { data: await blue() }; }
      catch { throw new ApiError(503, "QUOTE_UNAVAILABLE", "No pudimos actualizar la cotización. Podés cargarla a mano."); }
    });
  app.get(url, { preHandler: requireBookOwner }, async request => {
    const owner = request.authUser!.id;
    return withTransaction(async client => {
      await client.query("SET TRANSACTION ISOLATION LEVEL REPEATABLE READ READ ONLY");
      const book = await client.query("SELECT revision FROM finance_books WHERE user_id = $1", [owner]);
      return { data: await loadBook(client, owner, book.rows[0]?.revision ?? 0) };
    });
  });

  app.get<{ Params: { id: string }; Querystring: { before?: number } }>(url + "/history/:id", {
    preHandler: requireBookOwner,
    schema: {
      params: { type: "object", properties: { id: {type: "string", format: "uuid"} }, required: ["id"] },
      querystring: { type: "object", additionalProperties: false, properties: { before: {type: "integer", minimum: 1, maximum: 2147483647} } },
    },
  }, async request => {
    const page = await pool.query(recordSql + " AND id = $2 AND revision < $3 ORDER BY revision DESC LIMIT 25",
      [request.authUser!.id, request.params.id, request.query.before ?? 2147483647]);
    return { data: page.rows.map(row => ({ ...unpack(row), revision: row.revision, collection: row.collection })) };
  });

  app.post(url, {
    preHandler: requireBookOwner,
    schema: { body: {
      type: "object", additionalProperties: false, required: ["revision","changes","requestId"],
      properties: { revision: { type: "integer", minimum: 0 }, requestId: { type: "string", format: "uuid" },
        changes: { type: "object", minProperties: 1, maxProperties: collectionCount } },
    } },
  }, async request => {
    const owner = request.authUser!.id;
    try {
      const command = parseCommand(request.body);
      const data = await withTransaction(client => saveBook(client, owner, command, true));
      if (!data) throw new ApiError(409, "FINANCE_CONFLICT", "Tus datos cambiaron. Actualizá antes de continuar.");
      return { data };
    } catch (error) {
      if (error instanceof FinanceError) throw new ApiError(400, "INVALID_FINANCE_RECORD", error.message);
      throw error;
    }
  });
}
