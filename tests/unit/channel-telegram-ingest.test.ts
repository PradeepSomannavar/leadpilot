import { beforeEach, describe, expect, it, vi } from "vitest";

const writes: { tabela: string; op: string; payload?: unknown }[] = [];


let session: { telegram_bot_id: string | null; provider: string } | null = null;
let contactExisting: { id: string } | null = null;
let errorInsert: { code?: string; message: string } | null = null;

vi.mock("@/lib/channels/post-entry", () => ({
  applyPostInboundEffects: vi.fn(async () => undefined),
}));
vi.mock("@/lib/channels/mark-conversation", () => ({
  markConversationWithMessage: vi.fn(async () => undefined),
}));
vi.mock("@/lib/logger", () => ({ logger: { error: vi.fn(), warn: vi.fn(), info: vi.fn() } }));

const { ingestTelegramInbound } = await import("@/lib/channels/bot/ingest");
const { applyPostInboundEffects: applyEffectsPostEntry } = await import("@/lib/channels/post-entry");
const { markConversationWithMessage: markConversationWithMessage } = await import("@/lib/channels/mark-conversation");

function chain(table: string, op: string, payload?: unknown) {
  if (op === "insert" || op === "update") writes.push({ tabela: table, op, payload });
  const proxy: Record<string, unknown> = new Proxy(
    {},
    {
      get(t, prop) {
        if (prop === "maybeSingle" || prop === "single") {
          if (table === "channel_sessions") return async () => ({ data: session, error: null });
          if (table === "contacts") {
            if (op === "select") return async () => ({ data: contactExisting, error: null });


            return async () => ({ data: { id: "contact-1" }, error: null });
          }
          if (table === "messages")
            return async () =>
              errorInsert ? { data: null, error: errorInsert } : { data: { id: "msg-1" }, error: null };
          return async () => ({ data: null, error: null });
        }
        if (prop === "then") {
          return (ok: (v: unknown) => unknown) => ok({ data: [{ id: "row-1" }], error: null });
        }
        return (...args: unknown[]) => {
          if (["select", "eq", "is", "not"].includes(String(prop))) {
            writes.push({ tabela: table, op: String(prop), payload: args[0] });
          }
          return proxy;
        };
      },
    },
  );
  return proxy;
}

const admin = {
  from(table: string) {
    return {
      select: (cols: string) => chain(table, "select", cols),
      insert: (payload: unknown) => chain(table, "insert", payload),
      update: (payload: unknown) => chain(table, "update", payload),
    };
  },
  rpc: async (name: string) => {
    writes.push({ tabela: "rpc", op: name });
    if (name === "fn_upsert_wa_conversation") return { data: "conv-1", error: null };
    return { data: null, error: null };
  },
} as never;

function update(msgOver: Record<string, unknown> = {}) {
  return {
    update_id: 1,
    message: {
      message_id: 15,
      date: 1_767_000_000,
      chat: { id: 5551, type: "private" },
      from: { id: 42, is_bot: false, first_name: "Ana" },
      text: "oi",
      ...msgOver,
    },
  };
}

function call(table: string, op: string) {
  return writes.find((e) => e.tabela === table && e.op === op);
}

beforeEach(() => {
  writes.length = 0;
  session = { telegram_bot_id: "777", provider: "telegram" };
  contactExisting = null;
  errorInsert = null;
  vi.clearAllMocks();
});

describe("ingestion of a private message", () => {
  it("records contact with opaque social identity and DOES NOT record telephone number", async () => {
    const r = await ingestTelegramInbound(admin, {
      organizationId: "org-1",
      channelSessionId: "sess-1",
      payload: update(),
    });
    expect(r).toMatchObject({ status: "ingested", conversationId: "conv-1" });

    const insert = call("contacts", "insert");
    expect(insert?.payload).toMatchObject({
      organization_id: "org-1",
      social_identity: "telegram:777:42",
      source: "telegram",
    });
    expect(insert?.payload).not.toHaveProperty("phone_number");
  });

  it("the conversation gets the CHAT_ID as the address and the channel `telegram`", async () => {
    await ingestTelegramInbound(admin, {
      organizationId: "org-1",
      channelSessionId: "sess-1",
      payload: update(),
    });

    const upd = call("conversations", "update");
    expect(upd?.payload).toEqual({ channel: "telegram", provider_conversation_id: "5551" });
  });

  it("writes the message with the canonical id, client time and `external_device`", async () => {
    await ingestTelegramInbound(admin, {
      organizationId: "org-1",
      channelSessionId: "sess-1",
      payload: update(),
    });

    const msg = call("messages", "insert");
    expect(msg?.payload).toMatchObject({
      external_id: "tg:777:5551:15",
      direction: "inbound",
      sent_via: "external_device",
      type: "text",
      body: "oi",
      sent_at: new Date(1_767_000_000 * 1000).toISOString(),
    });
  });

  it("Conversation tagging uses the time the customer WROTE", async () => {
    await ingestTelegramInbound(admin, {
      organizationId: "org-1",
      channelSessionId: "sess-1",
      payload: update(),
    });
    expect(markConversationWithMessage).toHaveBeenCalledWith(
      admin,
      expect.objectContaining({
        direction: "inbound",
        canal: "telegram",
        at: new Date(1_767_000_000 * 1000).toISOString(),
      }),
    );
  });

  it("post-entry effects receive the channel — otherwise the business is born as WhatsApp", async () => {
    await ingestTelegramInbound(admin, {
      organizationId: "org-1",
      channelSessionId: "sess-1",
      payload: update(),
    });
    expect(applyEffectsPostEntry).toHaveBeenCalledWith(
      admin,
      expect.objectContaining({ canal: "telegram", origem: "telegram_webhook" }),
    );
  });

  it("contact that already exists (live record) is reused, not duplicated", async () => {
    contactExisting = { id: "contact-9" };
    await ingestTelegramInbound(admin, {
      organizationId: "org-1",
      channelSessionId: "sess-1",
      payload: update(),
    });
    expect(call("contacts", "insert")).toBeUndefined();
  });
});

describe("idempotence — Telegram redelivers what does not receive 200", () => {
  it("23505 becomes `duplicate` and the message is NOT marked again", async () => {
    errorInsert = { code: "23505", message: "duplicate key" };
    const r = await ingestTelegramInbound(admin, {
      organizationId: "org-1",
      channelSessionId: "sess-1",
      payload: update(),
    });
    expect(r).toEqual({ status: "duplicate", conversationId: "conv-1" });
    expect(markConversationWithMessage).not.toHaveBeenCalled();
    expect(applyEffectsPostEntry).not.toHaveBeenCalled();
  });

  it("error that is NOT a duplicate goes up — 500 is a writing failure, and the provider resends", async () => {
    errorInsert = { code: "23503", message: "fk violation" };
    await expect(
      ingestTelegramInbound(admin, {
        organizationId: "org-1",
        channelSessionId: "sess-1",
        payload: update(),
      }),
    ).rejects.toThrow(/telegram_ingest_insert_failed/);
  });
});

describe("refusals — update that doesn't matter doesn't touch the bank", () => {
  it("group: ignored, no contact and no conversation", async () => {
    const r = await ingestTelegramInbound(admin, {
      organizationId: "org-1",
      channelSessionId: "sess-1",
      payload: update({ chat: { id: -999, type: "group" } }),
    });
    expect(r).toMatchObject({ status: "ignored" });
    expect(call("contacts", "insert")).toBeUndefined();
    expect(call("conversations", "update")).toBeUndefined();
  });

  it("media: ignored (T2), without recording subtitles as message", async () => {
    const r = await ingestTelegramInbound(admin, {
      organizationId: "org-1",
      channelSessionId: "sess-1",
      payload: update({ text: undefined, document: { file_id: "x" } }),
    });
    expect(r).toMatchObject({ status: "ignored", reason: "document" });
    expect(call("messages", "insert")).toBeUndefined();
  });

  it("session from OTHER provider: ignored — webhook does not choose the channel", async () => {
    session = { telegram_bot_id: null, provider: "waha" };
    const r = await ingestTelegramInbound(admin, {
      organizationId: "org-1",
      channelSessionId: "sess-1",
      payload: update(),
    });
    expect(r).toEqual({ status: "ignored", reason: "canal_desconhecido" });
    expect(call("contacts", "insert")).toBeUndefined();
  });

  it("non-existent session (orphaned path token): ignored, no writing", async () => {
    session = null;
    const r = await ingestTelegramInbound(admin, {
      organizationId: "org-1",
      channelSessionId: "sess-1",
      payload: update(),
    });
    expect(r).toEqual({ status: "ignored", reason: "canal_desconhecido" });

    expect(writes.filter((e) => e.tabela === "rpc")).toHaveLength(0);
    expect(writes.some((e) => e.tabela === "contacts" || e.tabela === "messages")).toBe(false);
  });
});
