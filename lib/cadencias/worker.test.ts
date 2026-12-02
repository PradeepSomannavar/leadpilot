import { describe, expect, it } from "vitest";

import { assuntoDaResposta, avaliarRamo, type InscricaoRow } from "./worker";
import type { Passo } from "./tipos";

function enrollment(over: Partial<InscricaoRow> = {}): InscricaoRow {
  return {
    id: "insc-1",
    organization_id: "org-1",
    cadence_id: "cad-1",
    lead_id: "lead-1",
    contact_id: "contact-1",
    passo_atual_id: null,
    ultimo_email_em: null,
    ultimo_email_passo_id: null,
    aberturas: 0,
    emails_enviados: 0,
    tentativas: 0,
    inscrito_por: "user-1",
    ...over,
  };
}

const branchOpened = (times: number, insideOfDays: number): Extract<Passo, { tipo: "ramo" }> => ({
  id: "r1",
  tipo: "ramo",
  condicao: { tipo: "abriu", vezes: times, dentroDeDias: insideOfDays },
  sim: [],
  nao: [],
});

const branchClicked = (insideOfDays: number): Extract<Passo, { tipo: "ramo" }> => ({
  id: "r1",
  tipo: "ramo",
  condicao: { tipo: "clicou", dentroDeDias: insideOfDays },
  sim: [],
  nao: [],
});

describe("avaliarRamo — opened condition", () => {
  it("opening threshold reached: takes yes even before the deadline", () => {
    const now = new Date("2026-01-10T12:00:00Z");
    const enrollmentLocal = enrollment({ aberturas: 3, ultimo_email_em: "2026-01-09T12:00:00Z" });
    expect(avaliarRamo(branchOpened(2, 5), enrollmentLocal, now)).toBe(true);
  });

  it("threshold not reached and deadline pending: waits with null", () => {
    const now = new Date("2026-01-10T12:00:00Z");
    const enrollmentLocal = enrollment({ aberturas: 0, ultimo_email_em: "2026-01-09T12:00:00Z" });
    expect(avaliarRamo(branchOpened(2, 5), enrollmentLocal, now)).toBeNull();
  });

  it("deadline passed without reaching threshold: takes no", () => {
    const now = new Date("2026-01-20T12:00:00Z");
    const enrollmentLocal = enrollment({ aberturas: 1, ultimo_email_em: "2026-01-09T12:00:00Z" });
    expect(avaliarRamo(branchOpened(2, 5), enrollmentLocal, now)).toBe(false);
  });

  it("no email sent yet: decides immediately as no, never yes without data", () => {
    const now = new Date("2026-01-10T12:00:00Z");
    const enrollmentLocal = enrollment({ aberturas: 0, ultimo_email_em: null });
    expect(avaliarRamo(branchOpened(1, 5), enrollmentLocal, now)).toBe(false);
  });
});

describe("avaliarRamo — clicked/replied conditions without a data source", () => {
  it("never resolves to yes, only waits or takes no", () => {
    const insideOfDeadline = new Date("2026-01-10T12:00:00Z");
    const enrollmentLocal = enrollment({ ultimo_email_em: "2026-01-09T12:00:00Z" });
    expect(avaliarRamo(branchClicked(5), enrollmentLocal, insideOfDeadline)).toBeNull();

    const afterOfDeadline = new Date("2026-01-20T12:00:00Z");
    expect(avaliarRamo(branchClicked(5), enrollmentLocal, afterOfDeadline)).toBe(false);
  });
});

describe("assuntoDaResposta", () => {
  it("no previous step: generic 'Re:'", () => {
    expect(assuntoDaResposta([], null)).toBe("Re:");
  });

  it("finds the previous step's subject and prefixes Re:", () => {
    const steps: Passo[] = [
      { id: "e1", tipo: "email", assunto: "Uma ideia para a {{empresa}}", corpo: "x", mesmaConversa: false },
    ];
    expect(assuntoDaResposta(steps, "e1")).toBe("Re: Uma ideia para a {{empresa}}");
  });

  it("previous step without a subject (also a reply) uses the generic fallback", () => {
    const steps: Passo[] = [{ id: "e1", tipo: "email", assunto: "", corpo: "x", mesmaConversa: true }];
    expect(assuntoDaResposta(steps, "e1")).toBe("Re:");
  });
});
