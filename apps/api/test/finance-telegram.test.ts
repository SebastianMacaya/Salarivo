import assert from "node:assert/strict";
import test from "node:test";
process.env.DATABASE_URL ??= "postgresql://unused:unused@127.0.0.1:1/unused";
const { readTelegramEvent } = await import("../src/finance-telegram.ts");

const sender = { id: 505, is_bot: false };
const bot = { id: 101, is_bot: true };
const chat = { id: sender.id, type: "private" };
const date = Math.floor(Date.now() / 1000);
const message = { message_id: 13, date, text: "20 té", from: sender, chat };

test("Telegram only accepts recent direct text from a single private human sender", () => {
  const read = (msg: unknown) => readTelegramEvent({ message: msg, update_id: 15 }, String(bot.id));
  assert.equal(read(message)?.kind, "message");
  for (const patch of [
    { from: bot }, { from: { ...sender, id: 502 } }, { from: null }, { date: date - 601 }, { date: date + 60 },
    { chat: { ...chat, type: "group" } }, { via_bot: bot }, { business_connection_id: "test" },
    { forward_origin: { type: "user" } }, { edit_date: date }, { text: null }, { message_id: -1 },
  ]) assert.equal(read({ ...message, ...patch }), null);
  assert.equal(readTelegramEvent({ edited_message: message, update_id: 1 }, "101"), null);
});

test("Telegram buttons must be attached to the paired bot's own private message", () => {
  const preview = { ...message, from: bot };
  const action = { id: "synthetic-query", data: "save:" + "x".repeat(22), from: sender, message: preview };
  const read = (patch: object) => readTelegramEvent({ update_id: 1, callback_query: { ...action, ...patch } }, "101");
  assert.equal(read({})?.kind, "button");
  const nonce = "x".repeat(22);
  for (const data of ["pick:" + nonce + ":0", "pick:" + nonce + ":999", "next:" + nonce, "prev:" + nonce, "back:" + nonce]) {
    assert.equal(read({ data, message: { ...preview, edit_date: date } })?.kind, "button");
  }
  for (const suffix of ["", "00", "1000", "-1", "1.0", "1:1", "1 "]) {
    assert.equal(read({ data: "pick:" + nonce + ":" + suffix }), null);
  }
  for (const patch of [
    { message }, { message: { ...preview, from: { ...bot, id: 102 } } }, { from: bot },
    { data: "save:" }, { data: action.data + "x" }, { id: null }, { message: null },
  ]) assert.equal(read(patch), null);
});
