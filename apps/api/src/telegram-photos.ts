import { createCipheriv, createDecipheriv, createHmac, randomBytes } from "node:crypto";
import { telegramPhotoLimits } from "./telegram-receipt.ts";

export type Photo = { fileId: string; size?: number };
type BotMethod = "getMe" | "getWebhookInfo" | "setWebhook" | "getFile" | "sendMessage" | "editMessageText";
type ApiError = new (status: number, code: string, message: string) => Error;
export const object = (value: unknown): value is Record<string, unknown> =>
  !!value && typeof value === "object" && !Array.isArray(value);
const positive = (n: unknown): n is number => typeof n === "number" && Number.isSafeInteger(n) && n > 0;
export const botToken = /^[1-9]\d{4,15}:[a-zA-Z0-9_-]{30,64}$/;

// Telegram provides the high-entropy key material only on authenticated deliveries.
// Neither the stored fingerprint nor the encrypted token alone can open this envelope.
function photoKey(secret: string) {
  return createHmac("sha256", secret).update("salarivo:telegram:photos:v1").digest();
}
export function protectToken(token: string, secret: string, owner: string) {
  const iv = randomBytes(12);
  const cipher = createCipheriv("aes-256-gcm", photoKey(secret), iv);
  cipher.setAAD(Buffer.from(owner));
  const ciphertext = Buffer.concat([cipher.update(token, "utf8"), cipher.final()]);
  return Buffer.concat([iv, cipher.getAuthTag(), ciphertext]);
}
export function openPhotoToken(box: Buffer, secret: string, owner: string) {
  const decipher = createDecipheriv("aes-256-gcm", photoKey(secret), box.subarray(0, 12));
  decipher.setAAD(Buffer.from(owner));
  decipher.setAuthTag(box.subarray(12, 28));
  const token = Buffer.concat([decipher.update(box.subarray(28)), decipher.final()]).toString("utf8");
  if (!botToken.test(token)) throw new Error("INVALID_PHOTO_TOKEN");
  return token;
}

export function selectPhoto(sizes: unknown): Photo | null {
  if (!Array.isArray(sizes) || sizes.length > 16) return null;
  let selected: Photo | null = null, area = 0;
  for (const item of sizes) {
    if (!object(item) || typeof item.file_id !== "string" || !/^[A-Za-z0-9_-]{8,256}$/.test(item.file_id)
      || !positive(item.width) || !positive(item.height) || item.width > telegramPhotoLimits.side
      || item.height > telegramPhotoLimits.side || item.width * item.height > telegramPhotoLimits.pixels
      || (item.file_size !== undefined && (!positive(item.file_size) || item.file_size > telegramPhotoLimits.bytes))) continue;
    if (item.width * item.height > area) {
      area = item.width * item.height;
      selected = { fileId: item.file_id, ...(item.file_size && { size: item.file_size }) };
    }
  }
  return selected;
}

// Limit bytes even for chunked responses or incorrect Content-Length.
async function bounded(response: Response, limit: number): Promise<Buffer> {
  if (!response.ok || !response.body || Number(response.headers.get("content-length")) > limit) {
    await response.body?.cancel();
    throw new Error("INVALID_TELEGRAM_RESPONSE");
  }
  const reader = response.body.getReader();
  const chunks: Buffer[] = [];
  let total = 0;
  try {
    while (true) {
      const chunk = await reader.read();
      if (chunk.done) break;
      total += chunk.value.length;
      if (total > limit) throw new Error("TELEGRAM_RESPONSE_TOO_LARGE");
      chunks.push(Buffer.from(chunk.value));
    }
    return Buffer.concat(chunks, total);
  } finally {
    await reader.cancel().catch(() => {});
  }
}

// Token-bearing URLs, request bodies, transport errors and upstream descriptions must stay private.
export function telegramClient(token: string, { telegramFetch, ApiError }: { telegramFetch: typeof fetch; ApiError: ApiError }) {
  if (!botToken.test(token)) throw new ApiError(400, "INVALID_TOKEN", "Revisá el token de BotFather.");
  async function call(method: BotMethod, body: object = {}) {
    let response: unknown;
    try {
      const result = await telegramFetch("https://api.telegram.org/bot" + token + "/" + method, {
        method: "POST", redirect: "error", signal: AbortSignal.timeout(5000),
        headers: { "Content-Type": "application/json" }, body: JSON.stringify(body),
      });
      if (result.status === 401 || result.status === 404) {
        await result.body?.cancel();
        response = null;
      } else response = JSON.parse((await bounded(result, 64 * 1024)).toString("utf8"));
    } catch {
      throw new ApiError(503, "TELEGRAM_UNAVAILABLE", "No pudimos conectar con Telegram. Probá de nuevo.");
    }
    if (!object(response) || response.ok !== true) {
      throw new ApiError(400, "TELEGRAM_FAILED", "Telegram rechazó la conexión. Revisá el token de BotFather.");
    }
    return response.result;
  }
  async function photo(file: Photo): Promise<Buffer> {
    const meta = await call("getFile", { file_id: file.fileId });
    if (!object(meta) || typeof meta.file_path !== "string" || !/^photos\/[a-zA-Z0-9_-]{1,128}\.jpe?g$/.test(meta.file_path)
      || (meta.file_size !== undefined && (!positive(meta.file_size) || meta.file_size > telegramPhotoLimits.bytes))) {
      throw new Error("INVALID_PHOTO");
    }
    const response = await telegramFetch("https://api.telegram.org/file/bot" + token + "/" + meta.file_path,
      { method: "GET", redirect: "error", signal: AbortSignal.timeout(10_000) });
    if (!/^(image\/jpeg|application\/octet-stream)(;|$)/i.test(response.headers.get("content-type") ?? "")) {
      await response.body?.cancel();
      throw new Error("INVALID_PHOTO");
    }
    const bytes = await bounded(response, telegramPhotoLimits.bytes);
    if (!bytes.length || (meta.file_size && bytes.length !== meta.file_size) || (file.size && bytes.length !== file.size)) {
      throw new Error("INVALID_PHOTO");
    }
    return bytes;
  }
  return { call, photo };
}

// One local OCR subprocess at a time. Jobs never outlive the process or contain the image itself.
export class TelegramPhotoQueue {
  private waiting = new Map<string, () => Promise<void>>();
  private running: string | undefined;
  private rates = new Map<string, { until: number; count: number }>();
  private closed = false;
  private current?: Promise<void>;

  schedule(binding: string, work: () => Promise<void>): boolean {
    if (this.closed || this.running === binding || this.waiting.has(binding) || this.waiting.size >= 12) return false;
    const now = Date.now();
    for (const [key, rate] of this.rates) if (rate.until <= now) this.rates.delete(key);
    const rate = this.rates.get(binding) ?? { until: now + 60_000, count: 0 };
    if (rate.count >= 6) return false;
    this.rates.set(binding, { ...rate, count: rate.count + 1 });
    this.waiting.set(binding, work);
    setImmediate(() => this.next());
    return true;
  }
  private next() {
    if (this.running || this.closed) return;
    const [binding, work] = this.waiting.entries().next().value ?? [];
    if (!binding || !work) return;
    this.waiting.delete(binding);
    this.running = binding;
    this.current = work().catch(() => {}).finally(() => {
      this.running = undefined;
      this.next();
    });
  }
  cancel(binding: string) { this.waiting.delete(binding); }
  async close() {
    this.closed = true;
    this.waiting.clear();
    this.rates.clear();
    await this.current;
  }
}
