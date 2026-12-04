import { describe, expect, it } from "vitest";

import {
  MINIMO_DE_CASOS,
  calcularTaxas,
  type AtividadeDaEtapa,
  type EtapaDaTaxa,
} from "@/lib/metrics/taxa-da-etapa";

const NOW = Date.parse("2026-10-03T12:00:00.000Z");
const DAY = 86400000;
const WINDOW = {
  inicio: new Date(NOW - 365 * DAY).toISOString(),
  fim: new Date(NOW).toISOString(),
};


const STAGES: EtapaDaTaxa[] = [
  { id: "e1", is_won: false, is_lost: false },
  { id: "e2", is_won: false, is_lost: false },
  { id: "e3", is_won: true, is_lost: false },
  { id: "e4", is_won: false, is_lost: true },
];

function activity(
  leadId: string,
  from: string,
  to: string,
  when: number,
  payload: Record<string, string> | null = null,
): AtividadeDaEtapa {
  return {
    lead_id: leadId,
    performed_at: new Date(when).toISOString(),
    payload: (payload ?? { from_stage_id: from, to_stage_id: to }) as AtividadeDaEtapa["payload"],
  };
}


function trajectory(
  leadId: string,
  stage: string,
  outcome: string,
  when: number,
  payload: Record<string, string> | null = null,
): AtividadeDaEtapa[] {
  return [
    activity(leadId, "e1", stage, when - DAY),
    activity(leadId, stage, outcome, when, payload),
  ];
}

const not = (rates: ReturnType<typeof calcularTaxas>, id: string) =>
  rates.find((t) => t.etapa_id === id)!;

describe("calcularTaxas — the conta that the gestor lê to the lado of the field", () => {
  it("20 encerrados passaram by the etapa, 8 ganhos → sugestãthe 40% with «20 negócios» à vista", () => {
    const activities: AtividadeDaEtapa[] = [];
    for (let i = 0; i < 20; i++) {
      const outcome = i < 8 ? "e3" : "e4";
      activities.push(...trajectory(`l${i}`, "e2", outcome, NOW - (10 + i) * DAY));
    }
    const rate = not(calcularTaxas(activities, STAGES, WINDOW), "e2");
    expect(rate.total).toBe(20);
    expect(rate.ganhos).toBe(8);
    expect(rate.percentual).toBe(40);
    expect(rate.sugestao).toBe(40);
  });

  it("7 cases nãthe geram sugestãthe none — mas the contagem continues visível", () => {
    const activities: AtividadeDaEtapa[] = [];
    for (let i = 0; i < 7; i++) {
      activities.push(...trajectory(`l${i}`, "e2", i < 3 ? "e3" : "e4", NOW - (10 + i) * DAY));
    }
    const rate = not(calcularTaxas(activities, STAGES, WINDOW), "e2");
    expect(rate.total).toBe(7);
    expect(rate.ganhos).toBe(3);

    expect(rate.percentual).toBe(43);
    expect(rate.sugestao).toBeNull();
    expect(MINIMO_DE_CASOS).toBe(10);
  });

  it("etapa without histórico returns «without dados» (total 0, percentual null) — NEVER 0%", () => {
    const activities = trajectory("l1", "e1", "e3", NOW - DAY);
    const rate = not(calcularTaxas(activities, STAGES, WINDOW), "e2");
    expect(rate.total).toBe(0);
    expect(rate.ganhos).toBe(0);
    expect(rate.percentual).toBeNull();
    expect(rate.sugestao).toBeNull();
  });

  it("mover the negócio for ganho muda the contagem (the critério of aceite of the issue)", () => {
    const base = [activity("l1", "e1", "e2", NOW - 20 * DAY)];
    const before = not(calcularTaxas(base, STAGES, WINDOW), "e2");

    expect(before.total).toBe(0);

    const after = not(
      calcularTaxas([...base, activity("l1", "e2", "e3", NOW - DAY)], STAGES, WINDOW),
      "e2",
    );
    expect(after.total).toBe(1);
    expect(after.ganhos).toBe(1);
    expect(after.percentual).toBe(100);
  });

  it("the negócio open stays of fora of the conta", () => {
    const activities = [
      ...trajectory("l1", "e2", "e3", NOW - 5 * DAY),
      ...trajectory("l2", "e2", "e4", NOW - 5 * DAY),
      ...trajectory("l3", "e2", "e1", NOW - 5 * DAY),
    ];
    const rate = not(calcularTaxas(activities, STAGES, WINDOW), "e2");
    expect(rate.total).toBe(2);
    expect(rate.ganhos).toBe(1);
  });

  it("reaberto after of ganho nãthe conta how encerrado", () => {
    const activities = [
      ...trajectory("l1", "e2", "e3", NOW - 20 * DAY),
      activity("l1", "e3", "e1", NOW - 2 * DAY),
    ];
    const rate = not(calcularTaxas(activities, STAGES, WINDOW), "e2");
    expect(rate.total).toBe(0);
  });

  it("quem NASCEU in the etapa and saiu dela também passou by ela (payload `of`/`for`)", () => {


    const activities = [
      activity("l1", "e2", "e3", NOW - DAY, {
        motivo_do_handoff: "transferido",
        de: "e2",
        para: "e3",
      }),
    ];
    const rate = not(calcularTaxas(activities, STAGES, WINDOW), "e2");
    expect(rate.total).toBe(1);
    expect(rate.ganhos).toBe(1);
  });

  it("atividade fora of the janela nãthe conta — the número carrega the período dele", () => {
    const activities = trajectory("l1", "e2", "e3", NOW - 400 * DAY);
    const rate = not(calcularTaxas(activities, STAGES, WINDOW), "e2");
    expect(rate.total).toBe(0);
  });

  it("passagem by OUTRO funil nãthe conta: the etapas of lá nãthe estãthe in the lista", () => {
    const activities = [
      activity("l1", "x1", "x2", NOW - 10 * DAY),
      activity("l1", "x2", "x3", NOW - DAY),
    ];
    const rates = calcularTaxas(activities, STAGES, WINDOW);
    expect(rates.every((t) => t.total === 0)).toBe(true);
  });

  it("payload malformado (without etapa none) nãthe derruba the conta", () => {
    const activities = [
      activity("l1", "e1", "e2", NOW - 10 * DAY),
      { lead_id: "l1", performed_at: new Date(NOW - DAY).toISOString(), payload: null },
      { lead_id: "l2", performed_at: new Date(NOW - DAY).toISOString(), payload: "lixo" as never },
    ];
    const rates = calcularTaxas(activities, STAGES, WINDOW);
    expect(rates).toHaveLength(4);
    expect(not(rates, "e2").total).toBe(0);
  });
});
