import { buenosAiresDate, type Rate, type Quote } from "@salarivo/finance";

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
    const quote = quoteFrom(await readPublicData(fetchImpl, SOURCE, MAX_BYTES), Date.now());
    cached = { quote, expires: Date.now() + CACHE_MS };
    return quote;
  }

  return async () => {
    if (cached && cached.expires > Date.now()) return cached.quote;
    inFlight ??= refresh().finally(() => { inFlight = undefined; });
    return inFlight;
  };
}

async function readPublicData(fetchImpl: typeof fetch, url:string, limit:number) {
  const response = await fetchImpl(url, { redirect:"error",signal:AbortSignal.timeout(5000),headers:{Accept:"application/json"} });
  const reader = response.body?.getReader();
  if (!reader) throw new Error("Missing response");
  try {
    if (!response.ok || !response.headers.get("content-type")?.startsWith("application/json")) throw new Error("Unavailable");
    const chunks:Uint8Array[] = [];
    let size = 0;
    for (;;) {
      const part = await reader.read();
      if (part.done) break;
      size += part.value.length;
      if (size > limit) throw new Error("Response too large");
      chunks.push(part.value);
    }
    return Buffer.concat(chunks).toString("utf8");
  } finally {
    await reader.cancel().catch(()=>{});
  }
}

// Public, fixed rolling window for every user. No contract dates or identifiers.
export function publicLeaseIndex(fetchImpl = fetch) {
  let cache:Quote[] = [], expires = 0;
  let flight:Promise<Quote[]>|undefined;
  async function refresh() {
    const today = buenosAiresDate();
    const from = new Date(Date.parse(today)-949*86400000).toISOString().slice(0,10);
    const url = "https://api.bcra.gob.ar/estadisticas/v4.0/monetarias/40?desde="+from+"&hasta="+today+"&limit=1000";
    const raw = await readPublicData(fetchImpl,url,160000);
    const payload = JSON.parse(raw,(key,v,ctx?:{source?:string})=>key==="valor" && typeof v==="number" ? ctx?.source : v);
    const series = payload?.results?.[0];
    if (series?.idVariable!==40 || !Array.isArray(series.detalle) || !series.detalle.length || series.detalle.length>1000)
      throw new Error("Unexpected series");
    const seen = new Set<string>();
    const queriedAt = new Date().toISOString();
    const rows:Quote[] = [];
    for (const row of series.detalle) {
      const {fecha,valor} = row;
      if (typeof fecha!=="string" || fecha<from || fecha>today || seen.has(fecha) ||
          new Date(fecha).toISOString().slice(0,10)!==fecha || typeof valor!=="string" ||
          !DECIMAL.test(valor) || !/[1-9]/.test(valor)) throw new Error("Unexpected value");
      seen.add(fecha);
      rows.push({type:"icl",source:"BCRA · ICL, base 30/06/2020",value:valor,date:fecha,queriedAt});
    }
    const merged = new Map([...cache,...rows].map(q=>[q.date,q]));
    cache = [...merged.values()].filter(q=>q.date>=from).sort((a,b)=>b.date.localeCompare(a.date));
    expires = Date.now()+3600000;
    return cache;
  }
  return async () => {
    if (expires>Date.now()) return {quotes:cache,pending:false};
    flight ??= refresh().finally(()=>{flight=undefined;});
    try { return {quotes:await flight,pending:false}; }
    catch { return {quotes:cache,pending:true}; }
  };
}
