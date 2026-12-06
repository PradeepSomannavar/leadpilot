import { describe, expect, it, vi } from "vitest";

vi.mock("@/lib/revisao-por-km/modulo", () => ({
  isMileageReviewEnabled: vi.fn(async () => true),
  isMileageReviewEnabledWithMemo: vi.fn(async () => true),
}));

import { scheduleNextReviewOnCard } from "@/lib/revisao-por-km/no-card";
import { matchesDate } from "@/lib/automation/gatilho-de-data-do-funil";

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

function entryPoints(timezone: string | null = "America/Sao_Paulo", failureInTimezone = false) {
  const storedItems: Array<Record<string, unknown>> = [];
  return {
    gravados: storedItems,
    portas: {
      fusoDaOrganizacao: vi.fn(async () => {
        if (failureInTimezone) throw new Error("organizations indisponível");
        return timezone;
      }),
      gravarCampos: vi.fn(async (fieldsLocal: Record<string, unknown>) => {
        storedItems.push(fieldsLocal);
        return true;
      }),
    },
  };
}

describe("Schedule next review on card", () => {
  it("Saves the projected date using the ORGANIZATION day, not the server day", async () => {
    const { portas: p, gravados: storedItemsLocal } = entryPoints();

    const result = await scheduleNextReviewOnCard({
      settings: SETTINGS,
      campos: { data_retirada: "2026-01-01", km_atual: "3000" },
      portas: p,
      agora: new Date("2026-04-01T01:00:00Z"),
    });

    expect(result).toMatchObject({ status: "armada", data: "2026-10-25", campo: "proxima_revisao" });
    expect(storedItemsLocal).toEqual([{ proxima_revisao: "2026-10-25" }]);
    expect(matchesDate("2026-10-25", "2026-09-25", 30)).toBe(true);
  });

  it("Unreadable timezone uses the product default without blocking the date write", async () => {
    const { portas: p, gravados: storedItemsLocal2 } = entryPoints(null, true);

    const resultLocal = await scheduleNextReviewOnCard({
      settings: SETTINGS,
      campos: { data_retirada: "2026-01-01", km_atual: "3000" },
      portas: p,
      agora: new Date("2026-04-01T12:00:00Z"),
    });

    expect(resultLocal).toMatchObject({ status: "armada", data: "2026-10-28" });
    expect(storedItemsLocal2).toEqual([{ proxima_revisao: "2026-10-28" }]);
  });

  it("Editing without mileage changes does not rewrite or rearm", async () => {
    const { portas: p, gravados: storedItemsLocal3 } = entryPoints();

    const resultLocal2 = await scheduleNextReviewOnCard({
      settings: SETTINGS,
      camposAnteriores: { data_retirada: "2026-01-01", km_atual: "3000" },
      campos: { data_retirada: "2026-01-01", km_atual: "3000" },
      portas: p,
      agora: new Date("2026-04-01T12:00:00Z"),
    });

    expect(resultLocal2).toEqual({ status: "nenhuma_escrita", motivo: "ja_gravada" });
    expect(storedItemsLocal3).toEqual([]);
  });

  it("New mileage in the same week recalculates and rearms the reminder", async () => {
    const { portas: p, gravados: storedItemsLocal4 } = entryPoints();

    const resultLocal3 = await scheduleNextReviewOnCard({
      settings: SETTINGS,
      camposAnteriores: { data_retirada: "2026-01-01", km_atual: "3000", proxima_revisao: "2026-10-28" },
      campos: { data_retirada: "2026-01-01", km_atual: "6000", proxima_revisao: "2026-10-28" },
      portas: p,
      agora: new Date("2026-06-01T12:00:00Z"),
    });

    expect(resultLocal3.status).toBe("armada");
    expect(storedItemsLocal4).toEqual([{ proxima_revisao: "2026-09-10" }]);
  });

  it("BOUNDARY missing pickup date writes nothing and names the reason", async () => {
    const { portas: p, gravados: storedItemsLocal5 } = entryPoints();

    const resultLocal4 = await scheduleNextReviewOnCard({
      settings: SETTINGS,
      campos: { km_atual: "8000" },
      portas: p,
      agora: new Date("2026-04-01T12:00:00Z"),
    });

    expect(resultLocal4).toEqual({ status: "nenhuma_escrita", motivo: "sem_data_de_retirada" });
    expect(storedItemsLocal5).toEqual([]);
  });
});
