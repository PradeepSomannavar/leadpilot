import { describe, expect, it, vi } from "vitest";

import { armarProximaRevisao, mexeuNaQuilometragem } from "@/lib/revisao-por-km/decisao";
import { matchesDate } from "@/lib/automation/gatilho-de-data-do-funil";
import { configuracaoDeRevisaoPorKm, somarDias } from "@/lib/revisao-por-km/conta";

const FIELDS_OF_PIPELINE = [
  { key: "data_retirada", label: "Data da retirada", type: "date" },
  { key: "km_atual", label: "Km atual", type: "number" },
  { key: "proxima_revisao", label: "Próxima revisão", type: "date" },
  { key: "km_da_ultima_revisao", label: "Km da última revisão", type: "number" },
  { key: "data_da_ultima_revisao", label: "Data da última revisão", type: "date" },
] as const;

const SETTINGS = {
  fields: FIELDS_OF_PIPELINE,
  revisao_por_km: {
    campo_retirada: "data_retirada",
    campo_km: "km_atual",
    campo_saida: "proxima_revisao",
    campo_km_da_ultima_revisao: "km_da_ultima_revisao",
    campo_da_ultima_revisao: "data_da_ultima_revisao",
    intervalo_km: 10_000,
    prazo_meses: 12,
    dias_de_aviso: 30,
  },
};

const PROJECTED_DATE = "2026-10-28";

describe("Schedule next review", () => {
  it("Saves projected date in the output field reached by the 30-day trigger", async () => {
    const save = vi.fn(async () => true);

    const result = await armarProximaRevisao(
      {
        settings: SETTINGS,
        campos: { data_retirada: "2026-01-01", km_atual: "3000" },
        hoje: "2026-04-01",
      },
      save,
    );

    expect(result).toMatchObject({
      status: "armada",
      data: PROJECTED_DATE,
      campo: "proxima_revisao",
      dia_do_aviso: "2026-09-28",
    });
    expect(save).toHaveBeenCalledTimes(1);
    const [fieldsStoredItems] = save.mock.calls[0] as unknown as [Record<string, unknown>];
    expect(fieldsStoredItems).toEqual({ proxima_revisao: PROJECTED_DATE });

    expect(matchesDate(PROJECTED_DATE, "2026-09-28", 30)).toBe(true);
    expect(matchesDate(PROJECTED_DATE, "2026-09-27", 30)).toBe(false);
  });

  it("BOUNDARY decreasing mileage writes nothing and preserves the scheduled date", async () => {
    const saveLocal = vi.fn(async () => true);

    const resultLocal = await armarProximaRevisao(
      {
        settings: SETTINGS,
        campos: {
          data_retirada: "2026-01-01",
          km_da_ultima_revisao: 10_500,
          data_da_ultima_revisao: "2026-03-01",
          km_atual: 9_000,
          proxima_revisao: "2027-03-01",
        },
        hoje: "2026-05-01",
      },
      saveLocal,
    );

    expect(resultLocal).toEqual({ status: "nenhuma_escrita", motivo: "km_sem_avanco" });
    expect(saveLocal).not.toHaveBeenCalled();
  });

  it("BOUNDARY missing pickup date writes nothing with an explicit reason", async () => {
    const saveLocal2 = vi.fn(async () => true);

    const resultLocal2 = await armarProximaRevisao(
      { settings: SETTINGS, campos: { km_atual: 8_000 }, hoje: "2026-05-01" },
      saveLocal2,
    );

    expect(resultLocal2).toEqual({ status: "nenhuma_escrita", motivo: "sem_data_de_retirada" });
    expect(saveLocal2).not.toHaveBeenCalled();
  });

  it("BOUNDARY high-mileage customer saves today + 30 so the warning sends today", async () => {
    const saveLocal3 = vi.fn(async () => true);

    const resultLocal3 = await armarProximaRevisao(
      {
        settings: SETTINGS,
        campos: { data_retirada: "2026-01-01", km_atual: "38000" },
        hoje: "2026-11-12",
      },
      saveLocal3,
    );

    expect(resultLocal3).toMatchObject({ status: "armada", data: "2026-12-12" });
    const [fieldsStoredItemsLocal] = saveLocal3.mock.calls[0] as unknown as [Record<string, unknown>];
    expect(matchesDate(fieldsStoredItemsLocal.proxima_revisao, "2026-11-12", 30)).toBe(true);
  });

  it("An unchanged card date does not write or rearm reminders after a title PATCH", async () => {
    const saveLocal4 = vi.fn(async () => true);

    const resultLocal4 = await armarProximaRevisao(
      {
        settings: SETTINGS,
        campos: { data_retirada: "2026-01-01", km_atual: "3000", proxima_revisao: PROJECTED_DATE },
        hoje: "2026-04-01",
      },
      saveLocal4,
    );

    expect(resultLocal4).toEqual({ status: "nenhuma_escrita", motivo: "ja_gravada", detalhe: PROJECTED_DATE });
    expect(saveLocal4).not.toHaveBeenCalled();
  });

  it("An unconfigured pipeline writes nothing because rules were not requested", async () => {
    const saveLocal5 = vi.fn(async () => true);

    const resultLocal5 = await armarProximaRevisao(
      { settings: { fields: FIELDS_OF_PIPELINE }, campos: { km_atual: 1 }, hoje: "2026-04-01" },
      saveLocal5,
    );

    expect(resultLocal5).toEqual({ status: "nenhuma_escrita", motivo: "sem_configuracao" });
    expect(saveLocal5).not.toHaveBeenCalled();
  });

  it("A rejected write for a closed/missing card is not success", async () => {
    const resultLocal6 = await armarProximaRevisao(
      {
        settings: SETTINGS,
        campos: { data_retirada: "2026-01-01", km_atual: "3000" },
        hoje: "2026-04-01",
      },
      async () => false,
    );

    expect(resultLocal6).toEqual({ status: "falhou", motivo: "gravacao_recusada" });
  });
});

describe("Mileage changed", () => {
  const read = configuracaoDeRevisaoPorKm(SETTINGS);
  if (!read.ok) throw new Error("configuração de teste inválida");
  const config = read.config;

  it("New mileage recalculates", () => {
    expect(mexeuNaQuilometragem(config, { km_atual: "3000" }, { km_atual: "6000" })).toBe(true);
  });

  it("Nonmileage fields do not recalculate", () => {
    expect(mexeuNaQuilometragem(config, { km_atual: "3000" }, { km_atual: "3000" })).toBe(false);
  });

  it("Without a previous reading, calculates", () => {
    expect(mexeuNaQuilometragem(config, undefined, { km_atual: "3000" })).toBe(true);
  });
});

describe("Projected date is a valid calendar day", () => {
  it("Warning day is always 30 days before the date, including year rollover", async () => {
    const saveLocal6 = vi.fn(async () => true);
    const resultLocal7 = await armarProximaRevisao(
      {
        settings: SETTINGS,
        campos: { data_retirada: "2026-01-15", km_atual: "2900" },
        hoje: "2026-12-20",
      },
      saveLocal6,
    );
    expect(resultLocal7.status).toBe("armada");
    if (resultLocal7.status !== "armada") return;
    expect(resultLocal7.dia_do_aviso).toBe(somarDias(resultLocal7.data, -30));
  });
});
