import assert from "node:assert/strict";
import { randomBytes } from "node:crypto";
import test from "node:test";
import { openPhotoToken, protectToken, selectPhoto, telegramClient, TelegramPhotoQueue } from "../src/telegram-photos.ts";

const token = "987654321:" + randomBytes(26).toString("base64url");
const file = { fileId: "syntheticPhoto" };
const filePath = "photos/file_7.jpg";

test("photo credential opens only with the original delivery secret and owner", () => {
  const secret = randomBytes(32).toString("base64url");
  const box = protectToken(token, secret, "one");
  assert.ok(!box.includes(token));
  assert.equal(openPhotoToken(box, secret, "one"), token);
  assert.throws(() => openPhotoToken(box, secret, "two"));
  assert.throws(() => openPhotoToken(box, "other", "one"));
  box[20] = box[20]! ^ 1;
  assert.throws(() => openPhotoToken(box, secret, "one"));
});

test("photo selection honors size, pixel and dimensional limits regardless of order", () => {
  const frame = { file_id: file.fileId, width: 1500, height: 900 };
  const small = { ...frame, width: 120, file_id: "syntheticSmall" };
  const rejected = [{ ...frame, file_size: 5_000_000 }, { ...frame, width: 12000 },
    { ...frame, height: 4000, width: 4000 }, { ...frame, file_id: "../other" }, { ...frame, height: -1 }];
  assert.equal(selectPhoto(rejected), null);
  assert.deepEqual(selectPhoto([frame, ...rejected, small]), file);
});

test("untrusted Telegram files cannot choose a download destination or bypass size checks", async () => {
  for (const path of ["https://example.test/photo.jpg", "photos/../f.jpg", "photos/a.jpg?b", "documents/file_1.jpg", filePath]) {
    let called = 0;
    const client = telegramClient(token, {
      ApiError: class extends Error { constructor(_status: number, code: string) { super(code); } },
      telegramFetch: async (url, options) => {
        called++;
        assert.equal(options?.redirect, "error");
        if (called === 1) return Response.json({ ok: true, result: { file_path: path } });
        assert.ok(String(url).startsWith("https://api.telegram.org/file/bot"));
        return new Response(new Uint8Array(4 * 1024 * 1024 + 1), { headers: { "content-type": "image/jpeg" } });
      },
    });
    await assert.rejects(client.photo(file));
    assert.equal(called, path === filePath ? 2 : 1);
  }
});

test("photo queue defers work, limits each chat and drops cancelled entries", async () => {
  const queue = new TelegramPhotoQueue();
  const started = Promise.withResolvers<void>(), release = Promise.withResolvers<void>();
  const seen: string[] = [];
  const work = async () => { seen.push("one"); started.resolve(); await release.promise; };
  assert.ok(queue.schedule("one", work));
  assert.equal(queue.schedule("one", work), false);
  assert.ok(queue.schedule("two", async () => { seen.push("two"); }));
  assert.deepEqual(seen, []);
  await started.promise;
  assert.equal(queue.schedule("one", work), false);
  queue.cancel("two");
  release.resolve();
  await queue.close();
  assert.deepEqual(seen, ["one"]);
  assert.equal(queue.schedule("one", work), false);
});
