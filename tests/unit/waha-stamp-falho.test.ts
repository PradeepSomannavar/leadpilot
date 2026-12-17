import { describe, expect, it, vi } from "vitest";

vi.mock("@/lib/audit", () => ({ audit: vi.fn() }));

import { dispatchWahaEvent, type WahaEnvelope } from "@/lib/waha/ingest";


function adminThatFailureIn(rpcThatFailure: string): {
  admin: unknown;
  chamadas: Array<{ fn: string; args: Record<string, unknown> }>;
} {
  const calls: Array<{ fn: string; args: Record<string, unknown> }> = [];
  const returnOfTable = {
    insert: () => ({
      select: () => ({ maybeSingle: async () => ({ data: { id: "msg-1" }, error: null }) }),
    }),
    update: () => ({ eq: async () => ({ error: null }) }),
    select: () => ({
      eq: () => ({
        maybeSingle: async () => ({ data: null, error: null }),
        order: () => ({ limit: () => ({ maybeSingle: async () => ({ data: null, error: null }) }) }),
      }),
    }),
  };
  const admin = {
    from: () => returnOfTable,
    rpc: async (fn: string, args: Record<string, unknown>) => {
      calls.push({ fn, args });
      if (fn === rpcThatFailure) return { data: null, error: { message: "boom: a RPC caiu" } };
      if (fn === "fn_upsert_wa_contact") return { data: "contato-1", error: null };
      if (fn === "fn_upsert_wa_conversation") return { data: "conversa-1", error: null };
      return { data: null, error: null };
    },
  };
  return { admin, chamadas: calls };
}

const ENVELOPE: WahaEnvelope = {
  event: "message",
  session: "default",
  payload: {
    id: "false_5511999@c.us_ABC",
    from: "5511999999999@c.us",
    fromMe: false,
    body: "oi, tudo bem?",
    timestamp: 1_760_000_000,
  },
};

const SESSION = { id: "sessao-1", organization_id: "org-1" };

describe("failed conversation stamp", () => {
  it("issues whatsapp.conversation_mark_failed with conversation, direction and error", async () => {
    const { admin, chamadas: calls } = adminThatFailureIn("fn_mark_conversation_message");

    await dispatchWahaEvent(admin as never, SESSION as never, ENVELOPE, "req-1");

    const notice = calls.find((c) => c.fn === "emit_event");
    expect(notice, "nenhum emit_event foi chamado — a falha do carimbo sumiu").toBeDefined();
    expect(notice!.args.p_event_type).toBe("whatsapp.conversation_mark_failed");
    expect(notice!.args.p_entity_id).toBe("conversa-1");
    expect(notice!.args.p_organization_id).toBe("org-1");
    expect(notice!.args.p_payload).toMatchObject({ direction: "inbound", erro: "boom: a RPC caiu" });
  });

  it("DO NOT copy the message text to the event", async () => {
    const { admin, chamadas: calls } = adminThatFailureIn("fn_mark_conversation_message");
    await dispatchWahaEvent(admin as never, SESSION as never, ENVELOPE, "req-1");

    const notice = calls.find((c) => c.fn === "emit_event")!;
    expect(JSON.stringify(notice.args)).not.toContain("oi, tudo bem?");
  });

  it("does not issue a warning when the stamp is successful", async () => {
    const { admin, chamadas: calls } = adminThatFailureIn("nenhuma-rpc-falha-aqui");

    await dispatchWahaEvent(admin as never, SESSION as never, ENVELOPE, "req-1");

    expect(calls.some((c) => c.fn === "fn_mark_conversation_message")).toBe(true);
    const notices = calls.filter(
      (c) => c.fn === "emit_event" && c.args.p_event_type === "whatsapp.conversation_mark_failed",
    );
    expect(notices).toHaveLength(0);
  });
});
