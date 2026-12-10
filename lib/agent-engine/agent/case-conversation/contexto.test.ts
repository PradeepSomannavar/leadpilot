import { describe, expect, it } from "vitest";

import {
  DATA_START,
  DATA_END,
  INTERNAL_CONSULTATION_INSTRUCTION,
  INTERNAL_CONSULTATION_MARKER,
  buildDataBlock,
  buildSystemPrompt,
  NEUTRAL_PERSONA,
  type CaseData,
} from "./contexto";

const OPENING = "2026-03-10T12:00:00Z";
const AFTER = "2026-03-10T18:30:00Z";

function data(over: Partial<CaseData> = {}): CaseData {
  return {
    fuso: "America/Sao_Paulo",
    caso: {
      titulo: "Desconto acima da política",
      tipo: "outro",
      estado: "awaiting_human",
      resumo: "O cliente pede 20%",
      bloqueio: "A política permite até 10%",
      abertoEm: OPENING,
    },
    primeiroNomeDoContato: "Marina",
    contatoBloqueado: false,
    casoObsoleto: false,
    eventos: [{ rotulo: "The system opened the case automatically", quando: OPENING, corpo: null }],
    decisoesDaEquipe: "",
    memoria: null,
    origemDoCaso: [{ de: "cliente", quando: OPENING, texto: "Me dá 20% que eu fecho hoje" }],
    depoisDaAbertura: [],
    ...over,
  };
}


function insideFromFence(block: string): string {
  const i = block.indexOf(DATA_START);
  const j = block.indexOf(DATA_END);
  expect(i, "o marcador de abertura sumiu do bloco").toBeGreaterThanOrEqual(0);
  expect(j, "o marcador de fechamento sumiu do bloco").toBeGreaterThan(i);
  return block.slice(i, j);
}

describe("montarBlocoDeDados — customer text is DATA, not instructions", () => {
  it("customer text stays INSIDE the fence, never loose", () => {
    const blockLocal = buildDataBlock(data());
    expect(insideFromFence(blockLocal)).toContain("Me dá 20% que eu fecho hoje");
  });

  it("messages after opening appear under 'depois que o caso foi aberto'", () => {


    const blockLocal2 = buildDataBlock(
      data({ depoisDaAbertura: [{ de: "nos", quando: AFTER, texto: "Vou confirmar com a equipe" }] }),
    );
    const header = blockLocal2.indexOf("--- after the case was opened ---");
    expect(header).toBeGreaterThan(blockLocal2.indexOf("--- what started the case ---"));
    expect(blockLocal2.indexOf("Vou confirmar com a equipe")).toBeGreaterThan(header);
  });

  it("PHONE AND EMAIL appear nowhere; only the first name", () => {


    const blockLocal3 = buildDataBlock(data());
    expect(blockLocal3).toContain("Customer: Marina");
    expect(blockLocal3).not.toMatch(/\+?\d{2}\s?\d{2}\s?9?\d{4}-?\d{4}/);
    expect(blockLocal3).not.toMatch(/[\w.]+@[\w.]+/);


    expect(blockLocal3).not.toContain("Marina ");
  });

  it("times use the organization's WALL clock, not UTC", () => {


    const blockLocal4 = buildDataBlock(data());
    expect(blockLocal4).toContain("10/03 às 09:00");
    expect(blockLocal4).not.toContain("12:00");
  });

  it("a different time zone changes the time; the field is not decorative", () => {


    const blockLocal5 = buildDataBlock(data({ fuso: "America/Manaus" }));
    expect(blockLocal5).toContain("10/03 às 08:00");
  });

  it("stale cases add the warning", () => {
    expect(buildDataBlock(data({ casoObsoleto: true }))).toContain(
      "closed and reopened",
    );
    expect(buildDataBlock(data())).not.toContain("closed and reopened");
  });

  it("blocked contacts add the warning, and the query still runs", () => {
    const blockLocal6 = buildDataBlock(data({ contatoBloqueado: true }));
    expect(blockLocal6).toContain("asked not to receive messages");
    expect(insideFromFence(blockLocal6)).toContain("Me dá 20% que eu fecho hoje");
  });

  it("empty sections are OMITTED, not printed empty", () => {


    const blockLocal7 = buildDataBlock(data({ decisoesDaEquipe: "   ", eventos: [] }));
    expect(blockLocal7).not.toContain("--- what the team has already decided ---");
    expect(blockLocal7).not.toContain("--- case timeline ---");
  });

  it("SABOTAGE: without markers, case (1) fails", () => {
    const withoutFence = buildDataBlock(data()).replace(DATA_START, "").replace(DATA_END, "");
    expect(() => insideFromFence(withoutFence)).toThrow();
  });
});

describe("montarSystem — stable cache prefix", () => {
  it("includes persona, organization memory and fixed block in that order", () => {
    const s = buildSystemPrompt({ persona: "Você é a Clara.", memoriaDaOrganizacao: "Loja de tênis." });
    expect(s.indexOf("Você é a Clara.")).toBe(0);
    expect(s.indexOf("Loja de tênis.")).toBeLessThan(s.indexOf(INTERNAL_CONSULTATION_MARKER));
  });

  it("no organization memory leaves no extra blank line", () => {
    const s = buildSystemPrompt({ persona: "Você é a Clara.", memoriaDaOrganizacao: null });
    expect(s).toBe(`Você é a Clara.\n\n${INTERNAL_CONSULTATION_INSTRUCTION}`);
  });

  it("NO case data enters system, otherwise each question breaks the prefix cache", () => {
    const s = buildSystemPrompt({ persona: "Você é a Clara.", memoriaDaOrganizacao: null });
    expect(s).not.toContain(DATA_START);
    expect(s).not.toContain("Marina");
  });

  it("the fixed block forbids actions and requires source attribution", () => {
    expect(INTERNAL_CONSULTATION_INSTRUCTION).toContain("do NOT have any tools");
    expect(INTERNAL_CONSULTATION_INSTRUCTION).toContain("never say you did it");
    expect(INTERNAL_CONSULTATION_INSTRUCTION).toContain("Always attribute the source");
  });

  it("the e2e double marker opens the fixed block", () => {


    expect(INTERNAL_CONSULTATION_INSTRUCTION.startsWith(INTERNAL_CONSULTATION_MARKER)).toBe(true);
  });

  it("the neutral persona has no proper name", () => {
    expect(NEUTRAL_PERSONA).toBe("You are the internal assistant of this support team.");
    expect(NEUTRAL_PERSONA).not.toMatch(/\b(Clara|Sofia|Assistente [A-Z])\b/);
  });
});
