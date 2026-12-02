import { describe, expect, it, vi } from "vitest";

import { medirClima, NIVEIS_DE_CLIMA } from "@/lib/ai/decisao/clima";
import { registrarFalha } from "@/lib/ai/decisao/disjuntor";

function responseWithScore(score: number): Response {
  return new Response(
    JSON.stringify({
      model: "jev-1.13.0",
      answers: {
        clima: { type: "score", score, legend: {}, probabilities: { "0": 1 }, confidence: 0.9 },
      },
      usage: { input_tokens: 80, output_tokens: 18 },
    }),
    { status: 200, headers: { "content-type": "application/json" } },
  );
}


let seq = 0;
const newOrg = () => `org-clima-${++seq}`;

describe("medirClima", () => {
  it.each([
    [0, 0],
    [NIVEIS_DE_CLIMA.length - 1, 1],
    [(NIVEIS_DE_CLIMA.length - 1) / 2, 0.5],
  ])("normalizes scale level %s to %s in 0..1", async (raw, expected) => {
    const r = await medirClima(
      { organizationId: newOrg(), mensagem: "oi" },
      { buscarChave: async () => "tsk_x", fetchImpl: vi.fn().mockResolvedValue(responseWithScore(raw)) },
    );
    expect(r.ok).toBe(true);
    if (!r.ok) return;
    expect(r.score01).toBeCloseTo(expected, 5);
  });

  it("returns the answering version and input AND output tokens", async () => {


    const r = await medirClima(
      { organizationId: newOrg(), mensagem: "oi" },
      { buscarChave: async () => "tsk_x", fetchImpl: vi.fn().mockResolvedValue(responseWithScore(2)) },
    );
    expect(r).toMatchObject({ ok: true, modelo: "jev-1.13.0", tokensDeEntrada: 80, tokensDeSaida: 18 });
  });

  it("measured time is vendor-call time, not key lookup", async () => {


    const r = await medirClima(
      { organizationId: newOrg(), mensagem: "oi" },
      {
        buscarChave: async () => {
          await new Promise((ok) => setTimeout(ok, 80));
          return "tsk_x";
        },
        fetchImpl: vi.fn().mockResolvedValue(responseWithScore(2)),
      },
    );
    expect(r.ok).toBe(true);
    expect(r.latenciaMs).toBeLessThan(80);
  });

  it("without credentials, no score or network: the caller follows its current path", async () => {
    const fetchImpl = vi.fn();
    const r = await medirClima({ organizationId: newOrg(), mensagem: "oi" }, { buscarChave: async () => null, fetchImpl });
    expect(r, "sem credencial, o clima não é medido aqui — e isso não é um zero").toMatchObject({
      ok: false,
      motivo: "sem_credencial",
      tentouRede: false,
    });
    expect(fetchImpl).not.toHaveBeenCalled();
  });

  it("with an open circuit breaker, no network traffic or key read", async () => {
    const org = newOrg();
    registrarFalha(org, "limite_de_taxa", Date.now());
    const fetchKey = vi.fn(async () => "tsk_x");
    const fetchImpl = vi.fn();

    const r = await medirClima({ organizationId: org, mensagem: "oi" }, { buscarChave: fetchKey, fetchImpl });

    expect(r).toMatchObject({ ok: false, motivo: "disjuntor_aberto", tentouRede: false });
    expect(fetchImpl).not.toHaveBeenCalled();
    expect(fetchKey).not.toHaveBeenCalled();
  });

  it("three consecutive failures open the circuit breaker; the fourth message never leaves", async () => {
    const org = newOrg();
    const fetchImpl = vi.fn().mockImplementation(async () => new Response("{}", { status: 500 }));
    for (let i = 0; i < 3; i++) {
      await medirClima({ organizationId: org, mensagem: "oi" }, { buscarChave: async () => "tsk_x", fetchImpl });
    }
    const r = await medirClima({ organizationId: org, mensagem: "oi" }, { buscarChave: async () => "tsk_x", fetchImpl });

    expect(fetchImpl).toHaveBeenCalledTimes(3);
    expect(r).toMatchObject({ ok: false, motivo: "disjuntor_aberto" });
  });

  it("CPF, phone and email never reach the vendor (LGPD)", async () => {
    const fetchImpl = vi.fn().mockResolvedValue(responseWithScore(1));
    await medirClima(
      { organizationId: newOrg(), mensagem: "meu CPF é 123.456.789-09, fone +55 11 98765-4321, a@b.com" },
      { buscarChave: async () => "tsk_x", fetchImpl },
    );
    const [, init] = fetchImpl.mock.calls[0]!;
    const { state } = JSON.parse((init as RequestInit).body as string) as { state: string };
    expect(state).toContain("meu CPF é");
    expect(state).not.toMatch(/123\.456|98765|a@b\.com/);
  });

  it("an out-of-scale score becomes absence, not a rating", async () => {
    const r = await medirClima(
      { organizationId: newOrg(), mensagem: "oi" },
      { buscarChave: async () => "tsk_x", fetchImpl: vi.fn().mockResolvedValue(responseWithScore(99)) },
    );
    expect(r).toMatchObject({ ok: false, motivo: "resposta_ilegivel", tentouRede: true });
  });

  it("the sent question orders the scale from worst to best", async () => {


    const fetchImpl = vi.fn().mockResolvedValue(responseWithScore(2));
    await medirClima({ organizationId: newOrg(), mensagem: "oi" }, { buscarChave: async () => "tsk_x", fetchImpl });
    const [, init] = fetchImpl.mock.calls[0]!;
    const body = JSON.parse((init as RequestInit).body as string) as {
      questions: { clima: { criteria: string[] } };
    };
    expect(body.questions.clima.criteria).toEqual([...NIVEIS_DE_CLIMA]);
    expect(body.questions.clima.criteria[0]).toMatch(/customer angry, outraged or threatening to leave — open hostility toward whoever is replying:/i);
  });
});
