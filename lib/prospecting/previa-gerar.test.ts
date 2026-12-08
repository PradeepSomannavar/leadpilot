import { beforeEach, describe, expect, it, vi } from "vitest";

const mocks = vi.hoisted(() => ({ generate: vi.fn() }));
vi.mock("@/lib/agent-engine/agent/abordagem-de-formulario", () => ({
  generateFormOutreach: mocks.generate,
}));
vi.mock("@/lib/agent-engine/edge/llm/credentials", () => ({ llmEdgeConfigFromEnv: () => ({}) }));
vi.mock("@/lib/env", () => ({ env: {} }));

import { generateCandidatePreview } from "./previa-gerar";
import type { Prospect } from "./schema";

const AGENT = "55555555-5555-4555-8555-555555555555";
const CONFIG = {
  agent_id: AGENT,
  channel_session_id: "66666666-6666-4666-8666-666666666666",
  pipeline_id: "77777777-7777-4777-8777-777777777777",
  stage_id: "88888888-8888-4888-8888-888888888888",
  qualified_stage_id: "99999999-9999-4999-8999-999999999998",
  instruction: "Apresente a clínica com educação.",
  qualification: "Tem interesse em agendar avaliação.",
  daily_limit: 10,
  interval_minutes: 15,
  legal_basis_ref: "legítimo interesse, registro 1",
};
const SITE_OK = {
  ver: 1,
  classe: "site-ok",
  problemas: [],
  checklist: { tem: ["tel"], falta: [] },
  final_url: "https://vitta.test/",
  http_status: 200,
  tempo_ms: 300,
  conteudo_resumo: null,
  pagespeed: null,
  verificado_em: "2026-10-10T12:00:00.000Z",
  provisorio: false,
  tentativas: 0,
};
const DATA = {
  key: "k",
  name: "Clínica Vitta",
  category: "Estética",
  address: "Rua X",
  website: "https://vitta.test/",
  phone: null,
  maps_url: null,
  rating: 4.8,
  reviews: 120,
  emails: [],
  socials: [],
  site: SITE_OK,
} as unknown as Prospect;

function row(over: Record<string, unknown> = {}) {
  return {
    id: "33333333-3333-4333-8333-333333333333",
    data: DATA,
    status: "queued",
    contact_id: null as string | null,
    config: CONFIG as unknown,
    search: { niche: "clínica" } as { niche?: string } | null,
    ...over,
  };
}
const ORG = "99999999-9999-4999-8999-999999999999";
const pool = { query: vi.fn(async () => ({ rows: [] })) } as never;

beforeEach(() => {
  vi.clearAllMocks();
  mocks.generate.mockResolvedValue({ ok: true, texto: "Olá! Vi o site de vocês." });
});

describe("Generate candidate preview", () => {
  it("Generates from scratch without sending an outreach draft, even with a valid stored preview", async () => {
    const withPreview = {
      ...DATA,
      previa: {
        texto: "RASCUNHO-ANTIGO",
        baseada_em: `${SITE_OK.classe}@${SITE_OK.verificado_em}`,
        gerada_em: "2026-10-10T00:00:00.000Z",
        agente_id: AGENT,
      },
    } as unknown as Prospect;
    const r = await generateCandidatePreview(pool, ORG, row({ data: withPreview }));
    expect(r.ok).toBe(true);
    const dataLocal = (mocks.generate.mock.calls[0]![2] as { dados: Record<string, string> }).dados;
    expect(dataLocal["Rascunho de abordagem"]).toBeUndefined();
    expect(JSON.stringify(dataLocal)).not.toContain("RASCUNHO-ANTIGO");
  });

  it("Returns the preview anchored to audit key with agent and strategy", async () => {
    const r = await generateCandidatePreview(pool, ORG, row());
    if (!r.ok) throw new Error("esperava ok");
    expect(r.texto).toBe("Olá! Vi o site de vocês.");
    expect(r.previa.texto).toBe(r.texto);
    expect(r.previa.baseada_em).toBe(`site-ok@${SITE_OK.verificado_em}`);
    expect(r.previa.agente_id).toBe(AGENT);
    expect(r.estrategia.cenario).toBeTruthy();
    expect(r.score.valor).toBeGreaterThan(0);
    const call = mocks.generate.mock.calls[0]![2] as { tenantId: string; agentId: string };
    expect(call.tenantId).toBe(ORG);
    expect(call.agentId).toBe(AGENT);
  });

  it("Without contact, leadId is null; otherwise it is contact_id", async () => {
    await generateCandidatePreview(pool, ORG, row({ contact_id: null }));
    await generateCandidatePreview(pool, ORG, row({ contact_id: "44444444-4444-4444-8444-444444444444" }));
    expect((mocks.generate.mock.calls[0]![2] as { leadId: unknown }).leadId).toBeNull();
    expect((mocks.generate.mock.calls[1]![2] as { leadId: unknown }).leadId).toBe(
      "44444444-4444-4444-8444-444444444444",
    );
  });

  it("Caller-supplied personalization avoids one query per candidate", async () => {
    const queryLocal = vi.fn(async () => ({ rows: [] }));
    await generateCandidatePreview({ query: queryLocal } as never, ORG, row(), {
      personalizacao: { vendedor_nome: "Paulo" },
    });
    expect(queryLocal).not.toHaveBeenCalled();
    const instructionLocal = (mocks.generate.mock.calls[0]![2] as { instrucao: string }).instrucao;
    expect(instructionLocal).toContain("Paulo");
  });

  it("A web site without a verdict returns auditoria_pendente without model calls", async () => {
    const r = await generateCandidatePreview(
      pool,
      ORG,
      row({ data: { ...DATA, site: null } as unknown as Prospect }),
    );
    expect(r).toEqual({ ok: false, motivo: "auditoria_pendente" });
    expect(mocks.generate).not.toHaveBeenCalled();
  });

  it("Without website or verdict, derives sem-site and generates", async () => {
    const r = await generateCandidatePreview(
      pool,
      ORG,
      row({ data: { ...DATA, website: null, site: null } as unknown as Prospect }),
    );
    expect(r.ok).toBe(true);
    if (r.ok) expect(r.previa.baseada_em).toBe("sem-site@derivado");
  });

  it("Missing or partial agent configuration returns sem_agente without model calls", async () => {
    for (const config of [null, { instruction: "Oferecer uma avaliação comercial." }]) {
      const r = await generateCandidatePreview(pool, ORG, row({ config }));
      expect(r).toEqual({ ok: false, motivo: "sem_agente" });
    }
    expect(mocks.generate).not.toHaveBeenCalled();
  });

  it("Exit on message 2 omits audit/detail data and strategy instructions", async () => {
    const outside = {
      ...DATA,
      site: {
        ...SITE_OK,
        classe: "fora-do-ar",
        problemas: ["dns-morto"],
        final_url: null,
        http_status: null,
        conteudo_resumo: "Página de erro",
      },
    } as unknown as Prospect;
    const callLocal = async (exit_offer: "first_message" | "second_message") => {
      mocks.generate.mockClear();
      const r = await generateCandidatePreview(pool, ORG, row({ data: outside, config: { ...CONFIG, exit_offer } }));
      expect(r.ok).toBe(true);
      return mocks.generate.mock.calls[0]![2] as { dados: Record<string, string>; instrucao: string };
    };
    const first = await callLocal("first_message");
    expect(first.dados["Audit"]).toBeTruthy();
    expect(first.dados["Detalhe"]).toBe("Página de erro");
    expect(first.instrucao).toContain("Outreach strategy");
    const second = await callLocal("second_message");
    expect(second.dados).not.toHaveProperty("Audit");
    expect(second.dados).not.toHaveProperty("Detalhe");
    expect(second.instrucao).not.toContain("Outreach strategy");
  });

  it("A model producing no text returns ia_falhou with a reason and no text", async () => {
    mocks.generate.mockResolvedValue({ ok: false, reason: "sem_agente_publicado" });
    const r = await generateCandidatePreview(pool, ORG, row());
    expect(r).toEqual({ ok: false, motivo: "ia_falhou", detalhe: "sem_agente_publicado" });
  });
});
