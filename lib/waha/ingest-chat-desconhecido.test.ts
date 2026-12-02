import { describe, expect, it, vi } from "vitest";

vi.mock("@/lib/audit", () => ({ audit: vi.fn() }));

import { dispatchWahaEvent, parseChatId, type WahaEnvelope, type WahaPayload } from "@/lib/waha/ingest";

interface Double {
  admin: unknown;
  rpcs: Array<{ fn: string; args: Record<string, unknown> }>;
  messages: Array<Record<string, unknown>>;
}

function databaseOfLie(): Double {
  const rpcs: Array<{ fn: string; args: Record<string, unknown> }> = [];
  const messages: Array<Record<string, unknown>> = [];
  const query = () => {
    const q = {
      eq: () => q,
      in: () => q,
      limit: () => q,
      maybeSingle: async () => ({ data: null, error: null }),
    };
    return q;
  };
  const admin = {
    from: () => ({
      select: () => query(),
      insert: (row: Record<string, unknown>) => ({
        select: () => ({
          maybeSingle: async () => {
            messages.push(row);
            return { data: { id: `msg-${messages.length}` }, error: null };
          },
        }),
      }),
    }),
    rpc: async (fn: string, args: Record<string, unknown>) => {
      rpcs.push({ fn, args });
      if (fn === "fn_upsert_wa_contact") return { data: "contato-1", error: null };
      if (fn === "fn_upsert_wa_conversation") return { data: "conversa-1", error: null };
      return { data: null, error: null };
    },
  };
  return { admin, rpcs, messages };
}

const SESSION = { id: "sessao-1", organization_id: "org-1" };

function inbound(from: string): WahaEnvelope {
  const payload: WahaPayload = { id: `false_${from}_3EB0ABC`, from, fromMe: false, body: "oi" };
  return { event: "message.any", session: "default", payload };
}

describe("parseChatId distinguishes unknown from group", () => {
  it("Known readable formats remain unchanged", async () => {
    expect(parseChatId("5511999999999@c.us")).toEqual({ kind: "phone", phone: "+5511999999999", lid: null });
    expect(parseChatId("250302204792918@lid")).toEqual({ kind: "lid", phone: null, lid: "250302204792918" });
    expect(parseChatId("120363000000000000@g.us")).toEqual({ kind: "group", phone: null, lid: null });
    expect(parseChatId("5511999999999@s.whatsapp.net")).toEqual({
      kind: "phone",
      phone: "+5511999999999",
      lid: null,
    });
  });

  it("Unknown suffixes are NOT groups", async () => {
    expect(parseChatId("11111111111@newsletter").kind).toBe("unknown");
    expect(parseChatId("status@broadcast").kind).toBe("unknown");
    expect(parseChatId("").kind).toBe("unknown");
  });
});

describe("parseChatId validates phones before database access (#3519)", () => {
  it.each(["@c.us", "@s.whatsapp.net"])("Rejects invalid phones in %s", (suffix) => {
    for (const number of ["0", "", "+", "1234567", "1234567890123456", "++5511999999999", "5511abc9999999", "5511999999999\n"]) {
      expect(parseChatId(`${number}${suffix}`), number).toEqual({ kind: "unknown", phone: null, lid: null });
    }
  });

  it.each(["@c.us", "@s.whatsapp.net"])("Preserves valid boundaries in %s", (suffixLocal) => {
    for (const numberLocal of ["12345678", "5511999999999", "123456789012345"]) {
      for (const prefix of ["", "+"]) {
        expect(parseChatId(`${prefix}${numberLocal}${suffixLocal}`)).toEqual({ kind: "phone", phone: `+${numberLocal}`, lid: null });
      }
    }
  });
});

describe("Unknown chats leave a trace", () => {
  it("Emits whatsapp.chat_id_not_recognized instead of silently disappearing", async () => {
    const { admin, rpcs } = databaseOfLie();

    await dispatchWahaEvent(admin as never, SESSION as never, inbound("11111111111@newsletter"), "req-1");

    const notice = rpcs.find(
      (c) => c.fn === "emit_event" && c.args.p_event_type === "whatsapp.chat_id_not_recognized",
    );
    expect(notice, "o chat desconhecido foi descartado sem deixar rastro nenhum").toBeDefined();
    expect(notice!.args.p_organization_id).toBe("org-1");
  });

  it("Records SUFFIX, never contact identity", async () => {
    const { admin, rpcs } = databaseOfLie();

    await dispatchWahaEvent(admin as never, SESSION as never, inbound("11111111111@newsletter"), "req-1");

    const noticeLocal = rpcs.find(
      (c) => c.fn === "emit_event" && c.args.p_event_type === "whatsapp.chat_id_not_recognized",
    )!;
    expect(JSON.stringify(noticeLocal.args)).toContain("@newsletter");
    expect(JSON.stringify(noticeLocal.args), "vazou o identificador do contato para o log").not.toContain(
      "11111111111",
    );
  });

  it("Groups remain SILENTLY discarded because expected discard is not noise", async () => {
    const { admin, rpcs } = databaseOfLie();

    await dispatchWahaEvent(admin as never, SESSION as never, inbound("120363000000000000@g.us"), "req-1");

    const notices = rpcs.filter(
      (c) => c.fn === "emit_event" && c.args.p_event_type === "whatsapp.chat_id_not_recognized",
    );
    expect(notices).toHaveLength(0);
  });
});

describe("Unknown chats do NOT become contacts", () => {
  it("Never calls fn_upsert_wa_contact for kinds outside phone/lid", async () => {
    const { admin, rpcs, messages } = databaseOfLie();

    for (const chat of ["11111111111@newsletter", "status@broadcast", "120363000000000000@g.us", "0@s.whatsapp.net", "0@c.us"]) {
      await dispatchWahaEvent(admin as never, SESSION as never, inbound(chat), "req-1");
    }

    const kinds = rpcs.filter((c) => c.fn === "fn_upsert_wa_contact").map((c) => c.args.p_kind);
    expect(kinds, "vazou um kind não-endereçável para o upsert de contato").toEqual([]);
    expect(messages, "chat não endereçável não vira mensagem").toHaveLength(0);
  });

  it("Control: addressable chats still become contacts", async () => {
    const { admin, rpcs, messages } = databaseOfLie();

    await dispatchWahaEvent(admin as never, SESSION as never, inbound("5511999999999@c.us"), "req-1");

    const kinds = rpcs.filter((c) => c.fn === "fn_upsert_wa_contact").map((c) => c.args.p_kind);
    expect(kinds).toEqual(["phone"]);
    expect(messages).toHaveLength(1);
  });
});
