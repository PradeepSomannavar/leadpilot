import { describe, expect, it } from "vitest";

import {
  stagesToSave,
  MAX_STAGES,
  normalizeProposal,
  validateProposal,
  type PipelineProposal,
} from "@/lib/onboarding/pipeline-proposal";
import { PACKAGES, DEFAULT_PACKAGE } from "@/lib/onboarding/pipeline-packages";
import { STEPS_REQUIRING_STAGE, pipelineCoverage } from "@/lib/leads/agent-mapping";
import { slugFromName } from "@/lib/leads/stage-editing";

const OK: PipelineProposal = {
  nome: "Appointments",
  etapas: [
    { nome: "New contact", passo: "new" },
    { nome: "Conversando", passo: "contacted" },
    { nome: "Marcou", passo: "won" },
    { nome: "Não marcou", passo: "lost" },
  ],
};

describe("the quadros prontos", () => {
  it("every pacote é aceito by the próprio validador", () => {


    for (const p of PACKAGES) {
      const r = validateProposal(p.proposta);
      expect(r.ok ? [] : r.erros, p.id).toEqual([]);
    }
  });

  it("every pacote ensina the funcionário the percorrer the quadro inteiro", () => {


    for (const p of PACKAGES) {
      const coverage = pipelineCoverage(
        p.proposta.etapas.map((e, i) => ({
          id: String(i),
          name: e.nome,
          is_won: e.passo === "won",
          is_lost: e.passo === "lost",
          agent_stage_hint: e.passo,
        })),
      );
      expect(coverage.faltando, p.id).toEqual([]);
      expect(coverage.traduzidos, p.id).toBe(STEPS_REQUIRING_STAGE.length);
    }
  });

  it("none pacote fala the língua of manual of vendas", () => {


    const jargon = /\b(MQL|SQL|lead scoring|prospecção|prospecções|funil de topo|fundo de funil|nutri)\w*/i;
    const dirty = PACKAGES.flatMap((p) =>
      p.proposta.etapas.filter((e) => jargon.test(e.nome)).map((e) => `${p.id}: ${e.nome}`),
    );
    expect(dirty).toEqual([]);
  });

  it("the pacote of último recurso existe and é genérico", () => {
    expect(DEFAULT_PACKAGE.id).toBe("generico");
  });

  it("each pacote tem the id único", () => {
    const ids = PACKAGES.map((p) => p.id);
    expect(new Set(ids).size).toBe(ids.length);
  });
});

describe("normalizar", () => {
  it("tira espaçthe sobrando and colapsa espaçthe internal", () => {
    const p = normalizeProposal({
      nome: "  Agendamentos  ",
      etapas: [{ nome: " Novo   contato ", passo: "new" }],
    });
    expect(p.nome).toBe("Agendamentos");
    expect(p.etapas[0]?.nome).toBe("Novo contato");
  });

  it("junta the colunas that the pessoa leria how the mesma", () => {
    const p = normalizeProposal({
      nome: "X",
      etapas: [
        { nome: "Pós venda", passo: "new" },
        { nome: "Pos  Venda", passo: "contacted" },
      ],
    });
    expect(p.etapas.map((e) => e.nome)).toEqual(["Pós venda"]);
  });

  it("the etapa by passo — the segunda perde the passo, nãthe the vaga", () => {


    const p = normalizeProposal({
      nome: "X",
      etapas: [
        { nome: "Primeiro", passo: "new" },
        { nome: "Segundo", passo: "new" },
      ],
    });
    expect(p.etapas).toEqual([
      { nome: "Primeiro", passo: "new" },
      { nome: "Segundo", passo: null },
    ]);
  });

  it("passo that nãthe existe in the atendimento vira coluna without passo", () => {
    // O modelo inventa token ('mql', 'follow_up'); o CHECK do banco recusaria.
    const p = normalizeProposal({
      nome: "X",
      etapas: [{ nome: "Nutrição", passo: "mql" }],
    });
    expect(p.etapas[0]?.passo).toBeNull();
  });

  it("corta the excesso in vez of entregar the quadro that nãthe cabe in the tela", () => {
    const p = normalizeProposal({
      nome: "X",
      etapas: Array.from({ length: 20 }, (_, i) => ({ nome: `Etapa ${i}`, passo: null })),
    });
    expect(p.etapas).toHaveLength(MAX_STAGES);
  });

  it("aguenta lixo in the lugar of the lista without explodir", () => {


    expect(normalizeProposal({ nome: 42, etapas: "nada" }).etapas).toEqual([]);
    expect(normalizeProposal({}).etapas).toEqual([]);
    expect(normalizeProposal({ nome: "X", etapas: [null, 7, { passo: "new" }] }).etapas).toEqual([]);
  });

  it("nãthe inventa the coluna that falta", () => {


    const p = normalizeProposal({ nome: "X", etapas: [{ nome: "Só essa", passo: "new" }] });
    expect(p.etapas).toHaveLength(1);
    expect(validateProposal(p).ok).toBe(false);
  });
});

describe("validar", () => {
  it("aceita the mínimo that conta the história of venda", () => {
    expect(validateProposal(OK).ok).toBe(true);
  });

  it("rejection quadro without where fechar negócio", () => {

    // nenhum negócio deste tenant consegue ser fechado.
    const r = validateProposal({
      ...OK,
      etapas: OK.etapas.map((e) => (e.passo === "won" ? { ...e, passo: null } : e)),
    });
    expect(r.ok).toBe(false);
    expect(r.ok ? "" : r.erros.join(" ")).toMatch(/Closed/i);
  });

  it("rejection quadro without where colocar quem desistiu", () => {
    const r = validateProposal({
      ...OK,
      etapas: OK.etapas.map((e) => (e.passo === "lost" ? { ...e, passo: null } : e)),
    });
    expect(r.ok).toBe(false);
    expect(r.ok ? "" : r.erros.join(" ")).toMatch(/didn't close/i);
  });

  it("rejection quadro curto demais", () => {
    const r = validateProposal({ nome: "X", etapas: OK.etapas.slice(0, 2) });
    expect(r.ok).toBe(false);
  });

  it("rejection quadro without name", () => {
    expect(validateProposal({ ...OK, nome: "" }).ok).toBe(false);
  });

  it("acusa all the problemas of the vez", () => {


    const r = validateProposal({ nome: "", etapas: [] });
    expect(r.ok).toBe(false);
    expect(r.ok ? 0 : r.erros.length).toBeGreaterThanOrEqual(3);
  });
});

describe("virar rows of the database", () => {
  const rows = stagesToSave(OK, slugFromName);

  it("ganho and perda saem of the passo, NEVER of the field próprio", () => {

    // os dois. Uma fonte só é a forma de nunca discordar.
    for (const l of rows) {
      expect(l.is_won, l.nome).toBe(l.agent_stage_hint === "won");
      expect(l.is_lost, l.nome).toBe(l.agent_stage_hint === "lost");
    }
    expect(rows.filter((l) => l.is_won)).toHaveLength(1);
    expect(rows.filter((l) => l.is_lost)).toHaveLength(1);
  });

  it("the posições deixam espaçthe for arrastar the coluna between duas", () => {
    expect(rows.map((l) => l.position)).toEqual([1000, 2000, 3000, 4000]);
  });

  it("slugs that colidiriam recebem sufixo", () => {


    const l = stagesToSave(
      {
        nome: "X",
        etapas: [
          { nome: "Proposta!", passo: "new" },
          { nome: "Proposta?", passo: "contacted" },
        ],
      },
      slugFromName,
    );
    expect(new Set(l.map((x) => x.slug)).size).toBe(2);
  });

  it("preserva the ordem in that the pessoa aprovou the colunas", () => {
    expect(rows.map((l) => l.nome)).toEqual(OK.etapas.map((e) => e.nome));
  });
});
