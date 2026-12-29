import type { Rate } from "@salarivo/finance";

type PublicRate = Omit<Rate, "id">;
const SOURCE = "https://dolarapi.com/v1/dolares/blue";
const MAX_BYTES = 4096;
const CACHE_MS = 5 * 60_000;
const DECIMAL = /^(?:0|[1-9]\d{0,9})(?:\.\d{1,12})?$/;

function quoteFrom(raw: string, now: number): PublicRate {
  // Node 24 supplies the original token, preserving all provider decimals.
  const result = JSON.parse(raw, (key, value, context?: { source?: string }) =>
    (key === "compra" || key === "venta") && typeof value === "number" ? context?.source : value);
  const price = (v: unknown): v is string => typeof v === "string" && DECIMAL.test(v) && /[1-9]/.test(v);
  if (result?.casa !== "blue" || result.moneda !== "USD" || !price(result.compra) || !price(result.venta)
    || typeof result.fechaActualizacion !== "string" || !/^\d{4}-\d\d-\d\dT.*(?:Z|[+-]\d\d:\d\d)$/.test(result.fechaActualizacion)
    || !(Date.parse(result.fechaActualizacion) <= now)) throw new Error("Invalid public quote");
  return { label: "Dólar blue", source: "DolarAPI", at: new Date(result.fechaActualizacion).toISOString(),
    buy: result.compra, sell: result.venta };
}

export function publicBlueQuote(fetchImpl = fetch) {
  let cached: { quote: PublicRate; expires: number } | undefined;
  let inFlight: Promise<PublicRate> | undefined;

  async function refresh() {
    const response = await fetchImpl(SOURCE, { redirect: "error", signal: AbortSignal.timeout(4000),
      headers: { Accept: "application/json" } });
    const reader = response.body?.getReader();
    if (!reader) throw new Error("Missing response");
    try {
      if (!response.ok || !response.headers.get("content-type")?.startsWith("application/json")) throw new Error("Unavailable");
      const chunks: Uint8Array[] = [];
      let size = 0;
      for (;;) {
        const part = await reader.read();
        if (part.done) break;
        size += part.value.length;
        if (size > MAX_BYTES) throw new Error("Response too large");
        chunks.push(part.value);
      }
      const quote = quoteFrom(Buffer.concat(chunks).toString("utf8"), Date.now());
      cached = { quote, expires: Date.now() + CACHE_MS };
      return quote;
    } finally {
      await reader.cancel().catch(() => {});
    }
  }

  return async () => {
    if (cached && cached.expires > Date.now()) return cached.quote;
    inFlight ??= refresh().finally(() => { inFlight = undefined; });
    return inFlight;
  };
}
