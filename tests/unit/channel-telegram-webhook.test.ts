import { describe, expect, it } from "vitest";

import {
  readTelegramUpdate,
  telegramExternalId,
  telegramIdentity,
  verifyTelegramSecretToken,
} from "@/lib/channels/bot/webhook";

const SECRET = "0123456789abcdef0123456789abcdef";
const BOT = "777";

function update(over: Record<string, unknown> = {}, msgOver: Record<string, unknown> = {}) {
  return {
    update_id: 100,
    message: {
      message_id: 15,
      date: 1_767_000_000,
      chat: { id: 5551, type: "private", first_name: "Ana" },
      from: { id: 42, is_bot: false, first_name: "Ana", last_name: "Souza", username: "anasouza" },
      text: "oi, tudo bem?",
      ...msgOver,
    },
    ...over,
  };
}

describe("Telegram secret_token — the only proof of origin", () => {
  it("accept the secret that we recorded ourselves", () => {
    expect(verifyTelegramSecretToken(SECRET, SECRET)).toBe(true);
  });

  it("refuses different secret, including ONE character", () => {
    expect(verifyTelegramSecretToken(`${SECRET.slice(0, -1)}b`, SECRET)).toBe(false);
  });

  it("refuse missing or empty header — the POST path without proof", () => {
    expect(verifyTelegramSecretToken(null, SECRET)).toBe(false);
    expect(verifyTelegramSecretToken("", SECRET)).toBe(false);
  });

  it("failed closed when session has no secret (decryption returned null)", () => {
    expect(verifyTelegramSecretToken(SECRET, null)).toBe(false);
  });

  it("refuses secret that is too short — deciphering rubbish does not become a password", () => {
    expect(verifyTelegramSecretToken("curto", "curto")).toBe(false);
  });

  it("refuses different size without bursting at timingSafeEqual", () => {
    expect(() => verifyTelegramSecretToken("a".repeat(SECRET.length + 1), SECRET)).not.toThrow();
    expect(verifyTelegramSecretToken("a".repeat(SECRET.length + 1), SECRET)).toBe(false);
  });
});

describe("canonical id and identity", () => {
  it("the external_id loads the ROBOT: message_id is only unique within a bot conversation", () => {
    expect(telegramExternalId("111", "5551", 15)).toBe("tg:111:5551:15");
    expect(telegramExternalId("222", "5551", 15)).not.toBe(telegramExternalId("111", "5551", 15));
  });

  it("social identity is opaque and hidden by the robot", () => {
    expect(telegramIdentity("111", "42")).toBe("telegram:111:42");
  });
});

describe("readTelegramUpdate — what's in v1", () => {
  it("text message in private conversation", () => {
    const r = readTelegramUpdate(update(), BOT);
    expect(r.ok).toBe(true);
    if (!r.ok) return;
    expect(r.update).toMatchObject({
      externalId: "tg:777:5551:15",
      chatId: "5551",
      userId: "42",
      text: "oi, tudo bem?",
      displayName: "Ana Souza",
      sentAt: new Date(1_767_000_000 * 1000).toISOString(),
    });
  });

  it("`chat_id` is the ADDRESS of the response (the conversation is addressed by it)", () => {
    const r = readTelegramUpdate(update({}, { chat: { id: -1001234, type: "private" } }), BOT);
    expect(r.ok).toBe(true);
    if (!r.ok) return;


    expect(r.update.chatId).toBe("-1001234");
  });

  it("without civil name, go to @username", () => {
    const r = readTelegramUpdate(
      update({}, { from: { id: 42, is_bot: false, username: "anasouza" } }),
      BOT,
    );
    expect(r.ok && r.update.displayName).toBe("anasouza");
  });

  it("without `date`, the time is the arrival time — not a date invented in 1970", () => {
    const r = readTelegramUpdate(update({}, { date: undefined }), BOT);
    expect(r.ok).toBe(true);
    if (!r.ok) return;
    expect(new Date(r.update.sentAt).getTime()).toBeGreaterThan(Date.now() - 60_000);
  });
});

describe("readTelegramUpdate — what v1 REFUSES (and why respond 200)", () => {
  it("group/supergroup: outside of v1 (`groups: none` in capability)", () => {
    const r = readTelegramUpdate(update({}, { chat: { id: -999, type: "group" } }), BOT);
    expect(r).toEqual({ ok: false, motivo: "sem_interesse", detalhe: "chat.type=group" });
  });

  it("message from ANOTHER robot is not service", () => {
    const r = readTelegramUpdate(update({}, { from: { id: 1, is_bot: true } }), BOT);
    expect(r).toEqual({ ok: false, motivo: "sem_interesse", detalhe: "from.is_bot" });
  });

  it("media without text: T2 persists the attachment; v1 doesn't pretend that the subtitles are everything", () => {
    const r = readTelegramUpdate(update({}, { text: undefined, photo: [{ file_id: "x" }] }), BOT);
    expect(r).toEqual({ ok: false, motivo: "sem_interesse", detalhe: "photo" });
  });

  it("Message editing is not a new message", () => {
    const r = readTelegramUpdate({ update_id: 1, edited_message: { message_id: 1 } }, BOT);
    expect(r).toMatchObject({ ok: false, motivo: "sem_interesse" });
  });

  it("body that is not an object: 400, not 200", () => {
    for (const body of [null, "texto", 42, []]) {
      expect(readTelegramUpdate(body, BOT)).toMatchObject({ ok: false, motivo: "json_invalido" });
    }
  });

  it("message without `chat.id` is invalid, not an orphan contact", () => {
    const r = readTelegramUpdate(update({}, { chat: { type: "private" } }), BOT);
    expect(r).toMatchObject({ ok: false, motivo: "json_invalido", detalhe: "message.chat.id" });
  });
});
