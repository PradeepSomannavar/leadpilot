import { describe, expect, it, vi } from "vitest";

vi.mock("@/lib/audit", () => ({ audit: vi.fn() }));

import { dispatchWahaEvent, type WahaEnvelope } from "@/lib/waha/ingest";

/** Um admin de mentira que deixa tudo passar e QUEBRA só onde o teste manda. */
function adminQueFalhaEm(rpcQueFalha: string): {
  admin: unknown;
  chamadas: Array<{ fn: string; args: Record<string, unknown> }>;
} {
  const chamadas: Array<{ fn: string; args: Record<string, unknown> }> = [];
  const retornoDeTabela = {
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
    from: () => retornoDeTabela,
    rpc: async (fn: string, args: Record<string, unknown>) => {
      chamadas.push({ fn, args });
      if (fn === rpcQueFalha) return { data: null, error: { message: "boom: a RPC caiu" } };
      if (fn === "fn_upsert_wa_contact") return { data: "contato-1", error: null };
      if (fn === "fn_upsert_wa_conversation") return { data: "conversa-1", error: null };
      return { data: null, error: null };
    },
  };
  return { admin, chamadas };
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

describe("carimbo da conversa que falha", () => {
  it("emite whatsapp.conversation_mark_failed com a conversa, o sentido e o erro", async () => {
    const { admin, chamadas } = adminQueFalhaEm("fn_mark_conversation_message");

    await dispatchWahaEvent(admin as never, SESSION as never, ENVELOPE, "req-1");

    const aviso = chamadas.find((c) => c.fn === "emit_event");
    expect(aviso, "nenhum emit_event foi chamado — a falha do carimbo sumiu").toBeDefined();
    expect(aviso!.args.p_event_type).toBe("whatsapp.conversation_mark_failed");
    expect(aviso!.args.p_entity_id).toBe("conversa-1");
    expect(aviso!.args.p_organization_id).toBe("org-1");
    expect(aviso!.args.p_payload).toMatchObject({ direction: "inbound", erro: "boom: a RPC caiu" });
  });

  it("NÃO copia o texto da mensagem para o evento", async () => {
    const { admin, chamadas } = adminQueFalhaEm("fn_mark_conversation_message");
    await dispatchWahaEvent(admin as never, SESSION as never, ENVELOPE, "req-1");

    const aviso = chamadas.find((c) => c.fn === "emit_event")!;
    expect(JSON.stringify(aviso.args)).not.toContain("oi, tudo bem?");
  });

  it("não emite o aviso quando o carimbo dá certo", async () => {
    const { admin, chamadas } = adminQueFalhaEm("nenhuma-rpc-falha-aqui");

    await dispatchWahaEvent(admin as never, SESSION as never, ENVELOPE, "req-1");

    expect(chamadas.some((c) => c.fn === "fn_mark_conversation_message")).toBe(true);
    const avisos = chamadas.filter(
      (c) => c.fn === "emit_event" && c.args.p_event_type === "whatsapp.conversation_mark_failed",
    );
    expect(avisos).toHaveLength(0);
  });
});
