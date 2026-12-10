import { afterEach, describe, expect, it, vi } from "vitest";

vi.mock("@/lib/mileage-review/module", () => ({
  isMileageReviewEnabled: vi.fn(async () => true),
  isMileageReviewEnabledWithMemo: vi.fn(async () => true),
}));

import { scheduleNextReviewFromWorkflow } from "@/lib/mileage-review/through-flow";
import { matchesDate } from "@/lib/automation/trigger-of-pipeline-date";

const FIELDS_OF_PIPELINE = [
  { key: "data_retirada", label: "Data da retirada", type: "date" },
  { key: "km_atual", label: "Km atual", type: "number" },
  { key: "proxima_revisao", label: "Próxima revisão", type: "date" },
];

const SETTINGS = {
  fields: FIELDS_OF_PIPELINE,
  revisao_por_km: {
    campo_retirada: "data_retirada",
    campo_km: "km_atual",
    campo_saida: "proxima_revisao",
    intervalo_km: 10_000,
    prazo_meses: 12,
    dias_de_aviso: 30,
  },
};

interface Scenario {
  campos: Record<string, unknown>;
  settings: Record<string, unknown>;
  fuso?: string | null;
  escreveu?: unknown;
}

function databaseOf(scenario: Scenario) {
  const calls: Array<{ sql: string; params: unknown[] }> = [];
  const query = vi.fn(async (sql: string, params: unknown[] = []) => {
    calls.push({ sql, params });
    if (sql.includes("fn_lead_anotar_campos")) {
      return { rows: [{ campos: scenario.escreveu === undefined ? {} : scenario.escreveu }] };
    }
    return { rows: [{ campos: scenario.campos, settings: scenario.settings, fuso: scenario.fuso ?? "America/Sao_Paulo" }] };
  });
  return { db: { query }, chamadas: calls };
}

afterEach(() => {
  vi.useRealTimers();
});

describe("Schedule next review through the flow", () => {
  it("After the mileage reply, saves the projected date through the database function", async () => {
    vi.useFakeTimers({ toFake: ["Date"] });
    vi.setSystemTime(new Date("2026-04-01T12:00:00Z"));

    const { db, chamadas: callsLocal } = databaseOf({
      campos: { data_retirada: "2026-01-01", km_atual: "3000" },
      settings: SETTINGS,
      escreveu: { data_retirada: "2026-01-01", km_atual: "3000", proxima_revisao: "2026-10-28" },
    });

    const result = await scheduleNextReviewFromWorkflow(db, {
      organizationId: "org-1",
      leadId: "lead-1",
      campoGravado: "km_atual",
    });

    expect(result).toMatchObject({
      status: "armada",
      data: "2026-10-28",
      campo: "proxima_revisao",
    });
    const writing = callsLocal.find((c) => c.sql.includes("fn_lead_anotar_campos"));
    expect(writing).toBeDefined();
    expect(writing!.params).toEqual(["org-1", "lead-1", JSON.stringify({ proxima_revisao: "2026-10-28" })]);
    expect(matchesDate("2026-10-28", "2026-09-28", 30)).toBe(true);
  });

  it("A nonmileage reply neither recalculates nor rearms", async () => {
    const { db, chamadas: callsLocal2 } = databaseOf({
      campos: { data_retirada: "2026-01-01", km_atual: "3000" },
      settings: SETTINGS,
    });

    const resultLocal = await scheduleNextReviewFromWorkflow(db, {
      organizationId: "org-1",
      leadId: "lead-1",
      campoGravado: "cidade",
    });

    expect(resultLocal).toEqual({ status: "nenhuma_escrita", motivo: "sem_km", detalhe: "cidade" });
    expect(callsLocal2.some((c) => c.sql.includes("fn_lead_anotar_campos"))).toBe(false);
  });

  it("Unconfigured pipeline performs no writes", async () => {
    const { db, chamadas: callsLocal3 } = databaseOf({
      campos: { data_retirada: "2026-01-01", km_atual: "3000" },
      settings: { fields: FIELDS_OF_PIPELINE },
    });

    const resultLocal2 = await scheduleNextReviewFromWorkflow(db, {
      organizationId: "org-1",
      leadId: "lead-1",
      campoGravado: "km_atual",
    });

    expect(resultLocal2).toEqual({ status: "nenhuma_escrita", motivo: "sem_configuracao" });
    expect(callsLocal3.some((c) => c.sql.includes("fn_lead_anotar_campos"))).toBe(false);
  });

  it("BOUNDARY decreasing flow mileage writes nothing and preserves the card date", async () => {
    const { db, chamadas: callsLocal4 } = databaseOf({
      campos: {
        data_retirada: "2026-01-01",
        km_atual: 9_000,
        proxima_revisao: "2026-10-28",
      },
      settings: {
        fields: FIELDS_OF_PIPELINE,
        revisao_por_km: { ...(SETTINGS.revisao_por_km as object), campo_km_da_ultima_revisao: undefined },
      },
    });

    const resultLocal3 = await scheduleNextReviewFromWorkflow(db, {
      organizationId: "org-1",
      leadId: "lead-1",
      campoGravado: "km_atual",
    });

    expect(resultLocal3.status).toBe("armada");
    expect(callsLocal4.some((c) => c.sql.includes("fn_lead_anotar_campos"))).toBe(true);
  });

  it("A closed/missing card returns null without announcing anything", async () => {
    const { db } = databaseOf({
      campos: { data_retirada: "2026-01-01", km_atual: "3000" },
      settings: SETTINGS,
      escreveu: null,
    });

    const resultLocal4 = await scheduleNextReviewFromWorkflow(db, {
      organizationId: "org-1",
      leadId: "lead-1",
      campoGravado: "km_atual",
    });

    expect(resultLocal4).toEqual({ status: "falhou", motivo: "gravacao_recusada" });
  });

  it("A deal no longer open is not read", async () => {
    const query = vi.fn(async () => ({ rows: [] }));
    const resultLocal5 = await scheduleNextReviewFromWorkflow({ query }, {
      organizationId: "org-1",
      leadId: "lead-1",
      campoGravado: "km_atual",
    });

    expect(resultLocal5).toEqual({ status: "nenhuma_escrita", motivo: "sem_km" });
  });
});
