import { describe, expect, it, vi } from "vitest";

import { registraFalhaDeAtividade } from "@/lib/leads/activity-write-failure";

function supabaseFalse(rpcError: { message: string } | null = null) {
  const calls: Array<{ nome: string; args: Record<string, unknown> }> = [];
  return {
    chamadas: calls,
    client: {
      rpc: async (name: string, args: Record<string, unknown>) => {
        calls.push({ nome: name, args });
        return { error: rpcError };
      },
    },
  };
}

const FAILURE = {
  organizationId: "org-1",
  leadId: "lead-1",
  tipo: "stage_changed",
  origem: "leads/bulk",
  erro: "23514 violates check constraint",
  requestId: "req-1",
};

describe("the lost trace is counted, not swallowed", () => {
  it("the loss becomes an event in event_log, with what was lost and where", () => {
    return (async () => {
      const { client, chamadas: calls } = supabaseFalse();
      await registraFalhaDeAtividade(client as never, FAILURE);

      expect(calls).toHaveLength(1);
      expect(calls[0]!.nome).toBe("emit_event");
      const args = calls[0]!.args;
      expect(args.p_event_type).toBe("crm.activity_write_failed");
      expect(args.p_entity_id).toBe("lead-1");
      expect(args.p_organization_id).toBe("org-1");



      const payload = args.p_payload as Record<string, unknown>;
      expect(payload.activity_type).toBe("stage_changed");
      expect(payload.origem).toBe("leads/bulk");
      expect(payload.erro).toContain("23514");
    })();
  });

  it("missing error becomes explicit null, does not disappear from the payload", async () => {


    const { client, chamadas: calls } = supabaseFalse();
    await registraFalhaDeAtividade(client as never, { ...FAILURE, erro: undefined });
    const payload = calls[0]!.args.p_payload as Record<string, unknown>;
    expect(payload).toHaveProperty("erro");
    expect(payload.erro).toBeNull();
  });

  it("if UNTIL the warning fails, the process log remains — second line, not policy", async () => {
    const spy = vi.spyOn(console, "error").mockImplementation(() => {});
    const { client } = supabaseFalse({ message: "event_log fora do ar" });
    await registraFalhaDeAtividade(client as never, FAILURE);
    expect(spy).toHaveBeenCalledOnce();
    const [msg, detalhe] = spy.mock.calls[0]!;
    expect(msg).toContain("perdi o rastro E o aviso");
    expect(detalhe).toMatchObject({ lead: "lead-1", tipo: "stage_changed" });
    spy.mockRestore();
  });

  it("DO NOT throw: the main mutation has already occurred and cannot be undone by warning", async () => {
    const { client } = supabaseFalse({ message: "qualquer coisa" });
    await expect(registraFalhaDeAtividade(client as never, FAILURE)).resolves.toBeUndefined();
  });
});
