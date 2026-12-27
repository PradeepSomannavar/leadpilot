import { afterEach, beforeEach, describe, expect, it, vi } from "vitest";

import type { OutboundEnvelope } from "@/lib/channels/types";

const sent: { url: string; body: Record<string, unknown> }[] = [];
let answer: { ok: boolean; corpo: unknown; status?: number } = {
  ok: true,
  corpo: { ok: true, result: { message_id: 99 } },
};

const credsFake = vi.hoisted(() => ({ valor: null as null | { token: string; botId: string } }));

vi.mock("@/lib/supabase/admin", () => ({ createAdminClient: () => ({}) }));
vi.mock("@/lib/channels/bot/credentials", async (importOriginal) => {
  const real = await importOriginal<typeof import("@/lib/channels/bot/credentials")>();
  return {
    ...real,
    telegramCredsForBotId: async () => credsFake.valor,
  };
});

const { telegramAdapter, telegramChatIdFromExternalId, telegramMessageId } = await import(
  "@/lib/channels/adapters/telegram"
);

const ENVELOPE: OutboundEnvelope = {
  organizationId: "org-1",
  sessionRef: "777",
  to: "provider-chat",
  providerConversationId: "5551",
  kind: "text",
  body: "já resolvi, obrigado!",
};

beforeEach(() => {
  sent.length = 0;
  credsFake.valor = { token: "123456:segredo-do-bot", botId: "777" };
  answer = { ok: true, corpo: { ok: true, result: { message_id: 99 } } };
  vi.stubGlobal("fetch", async (url: string, init: RequestInit) => {
    sent.push({ url: String(url), body: JSON.parse(String(init.body)) as Record<string, unknown> });
    const status = answer.status ?? (answer.ok ? 200 : 400);
    return {
      ok: answer.ok,
      status,
      text: async () => JSON.stringify(answer.corpo),
      json: async () => answer.corpo,
    } as unknown as Response;
  });
});

afterEach(() => {
  vi.unstubAllGlobals();
});

describe("envio", () => {
  it("send it to the chat_id of the conversation, with link preview turned off", async () => {
    const r = await telegramAdapter.send(ENVELOPE);
    expect(sent).toHaveLength(1);
    expect(sent[0]!.url).toContain("/sendMessage");
    expect(sent[0]!.body).toMatchObject({
      chat_id: "5551",
      text: "já resolvi, obrigado!",
      disable_web_page_preview: true,
    });
    expect(r.externalId).toBe("tg:777:5551:99");
  });

  it("without known chat_id, LAUNCH — free send waits for first message", async () => {
    await expect(
      telegramAdapter.send({ ...ENVELOPE, providerConversationId: null }),
    ).rejects.toThrow(/telegram_no_conversation/);
    expect(sent).toHaveLength(0);
  });

  it("without credential in session, LAUNCH instead of pretending to send", async () => {
    credsFake.valor = null;
    await expect(telegramAdapter.send(ENVELOPE)).rejects.toThrow(/telegram_not_configured/);
    expect(sent).toHaveLength(0);
  });

  it("platform accepts sending without id: LAUNCH (caller cannot record `sent` without id)", async () => {
    answer = { ok: true, corpo: { ok: true, result: {} } };
    await expect(telegramAdapter.send(ENVELOPE)).rejects.toThrow(/telegram_send_without_id/);
  });

  it("Bot API error becomes exception with status — not an empty success", async () => {
    answer = { ok: false, status: 403, corpo: { ok: false, description: "bot was blocked by the user" } };
    await expect(telegramAdapter.send(ENVELOPE)).rejects.toThrow(/403/);
  });

  it("media is refused naming the slice — never the caption alone", async () => {
    await expect(telegramAdapter.send({ ...ENVELOPE, kind: "image" })).rejects.toThrow(
      /telegram_media_not_supported/,
    );
    expect(sent).toHaveLength(0);
  });

  it("empty body does not become a blank message on Telegram", async () => {
    await expect(telegramAdapter.send({ ...ENVELOPE, body: "   " })).rejects.toThrow(
      /telegram_empty_body/,
    );
  });

  it("quotes the message when the thread has the canonical id", async () => {
    await telegramAdapter.send({ ...ENVELOPE, replyToExternalId: "tg:777:5551:15" });
    expect(sent[0]!.body.reply_to_message_id).toBe(15);
  });

  it("canonical id of ANOTHER channel does not become a crooked quote", async () => {
    await telegramAdapter.send({ ...ENVELOPE, replyToExternalId: "zernio:abc:15" });
    expect(sent[0]!.body).not.toHaveProperty("reply_to_message_id");
  });

  it("the `beforeSend` runs BEFORE transport (this is the revalidation of the window)", async () => {
    const order: string[] = [];
    vi.stubGlobal("fetch", async (url: string, init: RequestInit) => {
      order.push("transporte");
      sent.push({ url: String(url), body: JSON.parse(String(init.body)) as Record<string, unknown> });
      return { ok: true, status: 200, text: async () => "{}", json: async () => answer.corpo } as unknown as Response;
    });
    await telegramAdapter.send({
      ...ENVELOPE,
      beforeSend: async () => {
        order.push("beforeSend");
      },
    });
    expect(order).toEqual(["beforeSend", "transporte"]);
  });
});

describe("recipient and chat_id from the canonical id", () => {


  const WITHOUT_PHONE = {
    isGroup: false,
    groupChatId: null,
    phoneNumber: null,
    waIdentity: null,
  };

  it("resolveRecipient returns the thread marker, never a phone", () => {
    expect(telegramAdapter.resolveRecipient(WITHOUT_PHONE)).toBe("provider-chat");
  });

  it("group has no recipient — v1 does not serve group", () => {
    expect(telegramAdapter.resolveRecipient({ ...WITHOUT_PHONE, isGroup: true })).toBeNull();
  });

  it("`isConfigured` is true: the credential lives in the session and this method is synchronous", () => {


    expect(telegramAdapter.isConfigured()).toBe(true);
  });

  it("extract chat and message from canonical id", () => {
    expect(telegramChatIdFromExternalId("tg:777:-1001234:15")).toBe("-1001234");
    expect(telegramMessageId("tg:777:-1001234:15")).toBe("15");
    expect(telegramMessageId("tg:777:5551:abc")).toBeNull();
    expect(telegramMessageId("whatsapp:5551")).toBeNull();
  });
});
