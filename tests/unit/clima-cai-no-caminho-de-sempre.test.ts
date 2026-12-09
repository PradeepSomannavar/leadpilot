import { describe, expect, it, vi } from "vitest";

import { measureMood } from "@/lib/ai/decision/clima";

let seq = 0;
const entry = () => ({ organizationId: `org-fallback-${++seq}`, mensagem: "adorei o atendimento!" });


const WITHOUT_CREDENTIAL = { buscarChave: async () => null };

describe("the mood falls the usual way", () => {
  it("without credentials, there is no measurement and nothing comes out of the machine", async () => {
    const fetchImpl = vi.fn();
    const r = await measureMood(entry(), { ...WITHOUT_CREDENTIAL, fetchImpl });

    expect(r, "sem nota = o worker segue para o LLM, como antes desta frente").toMatchObject({ ok: false });
    expect(fetchImpl, "nenhuma requisição — a ausência é configuração, não incidente").not.toHaveBeenCalled();
  });

  it.each([
    ["credencial recusada", 401],
    ["pergunta malformada nossa", 422],
    ["limite de taxa", 429],
    ["fornecedor sobrecarregado", 529],
    ["erro do fornecedor", 500],
  ])("%s (HTTP %i) returns absence, never a note", async (label, status) => {
    const r = await measureMood(entry(), {
      buscarChave: async () => "tsk_x",
      fetchImpl: vi.fn().mockResolvedValue(new Response("{}", { status })),
    });
    expect(r).toMatchObject({ ok: false, tentouRede: true });
  });

  it("network outage results in absence, never a note", async () => {
    const r = await measureMood(entry(), {
      buscarChave: async () => "tsk_x",
      fetchImpl: vi.fn().mockRejectedValue(new Error("fetch failed")),
    });
    expect(r).toMatchObject({ ok: false, motivo: "provedor_indisponivel", tentouRede: true });
  });

  it("NO failure becomes zero — the failure does not carry any grade", async () => {
    const failures = [
      { buscarChave: async () => null, fetchImpl: vi.fn() },
      { buscarChave: async () => "tsk_x", fetchImpl: vi.fn().mockResolvedValue(new Response("{}", { status: 529 })) },
      { buscarChave: async () => "tsk_x", fetchImpl: vi.fn().mockRejectedValue(new Error("x")) },
      {
        buscarChave: async () => "tsk_x",
        fetchImpl: vi.fn().mockResolvedValue(new Response(JSON.stringify({ answers: {} }), { status: 200 })),
      },
    ];
    for (const deps of failures) {
      const r = await measureMood(entry(), deps);
      expect(r.ok, "nenhuma falha pode produzir nota — nem a pior delas").toBe(false);
      expect("score01" in r, "e muito menos o zero").toBe(false);
    }
  });
});
