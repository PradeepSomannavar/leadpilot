import { beforeEach, describe, expect, it, vi } from "vitest";

const gate = vi.hoisted(() => ({
  ligada: vi.fn(async () => false),
  ligadaComMemo: vi.fn(async () => false),
}));
vi.mock("@/lib/revisao-por-km/modulo", () => ({
  revisaoPorKmLigada: gate.ligada,
  revisaoPorKmLigadaComMemo: gate.ligadaComMemo,
}));

import { armarProximaRevisaoNoCard } from "@/lib/revisao-por-km/no-card";
import { armarProximaRevisaoPeloFluxo } from "@/lib/revisao-por-km/pelo-fluxo";
import { gravarRespostaNoNegocio } from "@/lib/followup/atendimento";

const ORG = "00000000-0000-4000-8000-0000000000a1";
const LEAD = "00000000-0000-4000-8000-0000000000b2";
const CONTACT = "00000000-0000-4000-8000-0000000000c3";

const SETTINGS_WITH_SCHEDULE = {
  fields: [
    { key: "data_retirada", label: "Data da retirada", type: "date" },
    { key: "km_atual", label: "Km atual", type: "number" },
    { key: "proxima_revisao", label: "Próxima revisão", type: "date" },
  ],
  revisao_por_km: {
    campo_retirada: "data_retirada",
    campo_km: "km_atual",
    campo_saida: "proxima_revisao",
    intervalo_km: 10_000,
    prazo_meses: 12,
    dias_de_aviso: 30,
  },
};

function entryPointsCounted() {
  return {
    fusoDaOrganizacao: vi.fn(async () => "America/Sao_Paulo"),
    gravarCampos: vi.fn(async () => true),
  };
}

function countedPool(opts: { rowCountDoUpdate?: number; falhaNaLeitura?: boolean; settings?: unknown } = {}) {
  const queries: Array<{ sql: string; params: unknown[] }> = [];
  const query = vi.fn(async (sql: string, params: unknown[] = []) => {
    queries.push({ sql, params });
    if (/update crm_leads/.test(sql)) return { rows: [], rowCount: opts.rowCountDoUpdate ?? 1 };
    if (/fn_lead_anotar_campos/.test(sql)) return { rows: [{ campos: {} }], rowCount: 1 };
    if (opts.falhaNaLeitura) throw new Error("conexão caiu");
    return {
      rows: [
        {
          campos: { data_retirada: "2026-01-01", km_atual: "3000" },
          settings: opts.settings ?? SETTINGS_WITH_SCHEDULE,
          fuso: "America/Sao_Paulo",
        },
      ],
      rowCount: 1,
    };
  });
  return { db: { query } as never, consultas: queries };
}

beforeEach(() => {
  gate.ligada.mockReset().mockResolvedValue(false);
  gate.ligadaComMemo.mockReset().mockResolvedValue(false);
});

describe("CARD entry point with disabled module", () => {
  it("A pipeline WITHOUT rules skips the gate with no extra reads", async () => {
    const entryPoints = entryPointsCounted();
    const r = await armarProximaRevisaoNoCard({
      settings: { fields: SETTINGS_WITH_SCHEDULE.fields },
      campos: { km_atual: "3000" },
      portas: entryPoints,
    });
    expect(r).toEqual({ status: "nenhuma_escrita", motivo: "sem_configuracao" });
    expect(gate.ligada).not.toHaveBeenCalled();
    expect(entryPoints.fusoDaOrganizacao).not.toHaveBeenCalled();
    expect(entryPoints.gravarCampos).not.toHaveBeenCalled();
  });

  it("Null settings skip without queries", async () => {
    const entryPointsLocal = entryPointsCounted();
    const r = await armarProximaRevisaoNoCard({ settings: null, campos: { km_atual: "3000" }, portas: entryPointsLocal });
    expect(r.status).toBe("nenhuma_escrita");
    expect(gate.ligada).not.toHaveBeenCalled();
    expect(entryPointsLocal.fusoDaOrganizacao).not.toHaveBeenCalled();
  });

  it("A configured pipeline with disabled installation uses the gate and performs no other reads/writes", async () => {
    const entryPointsLocal2 = entryPointsCounted();
    const r = await armarProximaRevisaoNoCard({
      settings: SETTINGS_WITH_SCHEDULE,
      campos: { data_retirada: "2026-01-01", km_atual: "3000" },
      portas: entryPointsLocal2,
    });
    expect(r).toEqual({ status: "nenhuma_escrita", motivo: "modulo_desligado" });
    expect(gate.ligada).toHaveBeenCalledTimes(1);
    expect(entryPointsLocal2.fusoDaOrganizacao).not.toHaveBeenCalled();
    expect(entryPointsLocal2.gravarCampos).not.toHaveBeenCalled();
  });

  it("Control: the enabled module saves the same input; the gate is not always false", async () => {
    gate.ligada.mockResolvedValue(true);
    const entryPointsLocal3 = entryPointsCounted();
    const r = await armarProximaRevisaoNoCard({
      settings: SETTINGS_WITH_SCHEDULE,
      campos: { data_retirada: "2026-01-01", km_atual: "3000" },
      portas: entryPointsLocal3,
      agora: new Date("2026-04-01T12:00:00Z"),
    });
    expect(r).toMatchObject({ status: "armada", data: "2026-10-28" });
    expect(entryPointsLocal3.gravarCampos).toHaveBeenCalledTimes(1);
  });
});

describe("SCRIPT entry point with disabled module", () => {
  it("Gate precedes deal reading with zero pool queries", async () => {
    const { db, consultas: queriesLocal } = countedPool();
    const r = await armarProximaRevisaoPeloFluxo(db, { organizationId: ORG, leadId: LEAD, campoGravado: "km_atual" });
    expect(r).toEqual({ status: "nenhuma_escrita", motivo: "modulo_desligado" });
    expect(queriesLocal).toHaveLength(0);
    expect(gate.ligadaComMemo).toHaveBeenCalledTimes(1);
  });

  it("Script uses the memoized hot-path read, never the unmemoized read", async () => {
    const { db } = countedPool();
    await armarProximaRevisaoPeloFluxo(db, { organizationId: ORG, leadId: LEAD });
    expect(gate.ligadaComMemo).toHaveBeenCalled();
    expect(gate.ligada).not.toHaveBeenCalled();
  });
});

describe("Save deal reply — restructured return remains unchanged", () => {
  const args = { organizationId: ORG, contactId: CONTACT, leadId: LEAD, campo: "km_atual", valor: "3000" };

  it("Disabled + saved returns true with ONE update query as on main", async () => {
    const { db, consultas: queriesLocal2 } = countedPool();
    expect(await gravarRespostaNoNegocio(db, args)).toBe(true);
    expect(queriesLocal2).toHaveLength(1);
    expect(queriesLocal2[0]!.sql).toMatch(/update crm_leads/);
  });

  it("Unsaved closed/anonymized cards return false without consulting the gate", async () => {
    const { db, consultas: queriesLocal3 } = countedPool({ rowCountDoUpdate: 0 });
    expect(await gravarRespostaNoNegocio(db, args)).toBe(false);
    expect(queriesLocal3).toHaveLength(1);
    expect(gate.ligadaComMemo).not.toHaveBeenCalled();
  });

  it("Missing rowCount still means unsaved", async () => {
    const query = vi.fn(async () => ({ rows: [], rowCount: null }));
    expect(await gravarRespostaNoNegocio({ query } as never, args)).toBe(false);
  });

  it("Enabled + saved returns true and projects using the script organizationId", async () => {
    gate.ligadaComMemo.mockResolvedValue(true);
    const { db, consultas: queriesLocal4 } = countedPool();
    expect(await gravarRespostaNoNegocio(db, args)).toBe(true);
    const read = queriesLocal4.find((c) => /from crm_leads l/.test(c.sql));
    const writing = queriesLocal4.find((c) => /fn_lead_anotar_campos/.test(c.sql));
    expect(read?.params.slice(0, 2)).toEqual([ORG, LEAD]);
    expect(writing?.params.slice(0, 2)).toEqual([ORG, LEAD]);
  });

  it("Enabled with failed projection preserves saved mileage and true", async () => {
    gate.ligadaComMemo.mockResolvedValue(true);
    const { db } = countedPool({ falhaNaLeitura: true });
    expect(await gravarRespostaNoNegocio(db, args)).toBe(true);
  });

  it("Enabled with throwing gate preserves saved mileage and true", async () => {
    gate.ligadaComMemo.mockRejectedValue(new Error("inesperado"));
    const { db } = countedPool();
    expect(await gravarRespostaNoNegocio(db, args)).toBe(true);
  });
});
