import { describe, expect, it } from "vitest";

import {
  mileageReviewConfiguration,
  daysBetween,
  fieldMileage,
  projectNextReview,
  addDays,
  addMonths,
} from "@/lib/mileage-review/account";

const FIELDS_OF_PIPELINE = [
  { key: "data_retirada", label: "Data da retirada", type: "date" },
  { key: "km_atual", label: "Km atual", type: "number" },
  { key: "proxima_revisao", label: "Próxima revisão", type: "date" },
  { key: "km_da_ultima_revisao", label: "Km da última revisão", type: "number" },
  { key: "data_da_ultima_revisao", label: "Data da última revisão", type: "date" },
  { key: "cor_do_veiculo", label: "Color", type: "text" },
] as const;

function settingsWith(extra: Record<string, unknown> = {}): Record<string, unknown> {
  return {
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
      ...extra,
    },
  };
}

function config(extra: Record<string, unknown> = {}) {
  const read = mileageReviewConfiguration(settingsWith(extra));
  if (!read.ok) throw new Error(`configuração de teste inválida: ${read.motivo}`);
  return read.config;
}

describe("Pipeline configuration (#4376)", () => {
  it("A pipeline without the key is not an error because the rules were not requested", () => {
    expect(mileageReviewConfiguration({ fields: FIELDS_OF_PIPELINE })).toEqual({
      ok: false,
      motivo: "ausente",
    });
  });

  it("Rejects CONTACT fields because the trigger scans cards, not contact records", () => {
    const settings = settingsWith();
    (settings.fields as unknown[]).push({
      key: "km_do_contato",
      label: "Km",
      type: "number",
      escopo: "contato",
    });
    const readLocal = mileageReviewConfiguration({ ...settings, revisao_por_km: { ...(settings.revisao_por_km as object), campo_km: "km_do_contato" } });
    expect(readLocal).toEqual({ ok: false, motivo: "campo_do_contato", detalhe: "campo_km=km_do_contato" });
  });

  it("Rejects non-DATE output fields and names the field", () => {
    const readLocal2 = mileageReviewConfiguration(settingsWith({ campo_saida: "cor_do_veiculo" }));
    expect(readLocal2).toEqual({
      ok: false,
      motivo: "tipo_do_campo",
      detalhe: "campo_saida=cor_do_veiculo:text",
    });
  });

  it("Rejects nonexistent pipeline fields instead of projecting nowhere", () => {
    const readLocal3 = mileageReviewConfiguration(settingsWith({ campo_retirada: "data_de_entrega" }));
    expect(readLocal3).toEqual({
      ok: false,
      motivo: "campo_desconhecido_no_funil",
      detalhe: "campo_retirada=data_de_entrega",
    });
  });

  it("Rejects zero interval, zero deadline and negative warning", () => {
    expect(mileageReviewConfiguration(settingsWith({ intervalo_km: 0 }))).toEqual({
      ok: false,
      motivo: "intervalo_invalido",
    });
    expect(mileageReviewConfiguration(settingsWith({ prazo_meses: 0 }))).toEqual({
      ok: false,
      motivo: "prazo_invalido",
    });
    expect(mileageReviewConfiguration(settingsWith({ dias_de_aviso: -1 }))).toEqual({
      ok: false,
      motivo: "aviso_invalido",
    });
  });

  it("Previous-review fields must appear together", () => {
    const readLocal4 = mileageReviewConfiguration(
      settingsWith({ campo_km_da_ultima_revisao: "km_da_ultima_revisao", campo_da_ultima_revisao: undefined }),
    );
    expect(readLocal4).toEqual({
      ok: false,
      motivo: "campo_obrigatorio",
      detalhe: "campo_da_ultima_revisao",
    });
  });
});

describe("Pure calendar calculations", () => {
  it("Counts days between dates and advances in days", () => {
    expect(daysBetween("2026-01-01", "2026-04-01")).toBe(90);
    expect(addDays("2026-01-01", 210)).toBe("2026-07-30");
    expect(daysBetween("2026-04-01", "2026-01-01")).toBe(-90);
  });

  it("Month addition uses anniversaries clamped to month end", () => {
    expect(addMonths("2026-01-15", 12)).toBe("2027-01-15");
    expect(addMonths("2026-01-31", 1)).toBe("2026-02-28");
    expect(addMonths("2024-02-29", 12)).toBe("2025-02-28");
  });

  it("Mileage accepts numbers and form text but rejects nonnumbers", () => {
    expect(fieldMileage(12000)).toBe(12000);
    expect(fieldMileage("12000")).toBe(12000);
    expect(fieldMileage("12.000")).toBe(12000);
    expect(fieldMileage("12000,5")).toBe(12000.5);
    expect(fieldMileage("uns 12 mil")).toBeNull();
    expect(fieldMileage("")).toBeNull();
    expect(fieldMileage(-5)).toBeNull();
  });
});

type Case = {
  nome: string;
  campos: Record<string, unknown>;
  hoje: string;
  esperado: Record<string, unknown>;
};

const TABLE: Case[] = [
  {
    nome: "3.000 km em 90 dias → 33,3 km/dia → marco de 10 mil em 210 dias",
    campos: { data_retirada: "2026-01-01", km_atual: "3000" },
    hoje: "2026-04-01",
    esperado: {
      status: "projetada",
      data: "2026-10-28",
      dia_do_aviso: "2026-09-28",
      marco_km: 10_000,
      ritmo_km_por_dia: 33.3,
      dias_ate_a_revisao: 210,
      limitada_pelo_prazo: false,
      ajustada_pelo_aviso: false,
      ja_gravada: false,
    },
  },
  {
    nome: "BORDA 12 meses antes do km: quem roda pouco vence no aniversário da retirada",
    campos: { data_retirada: "2026-01-01", km_atual: 500 },
    hoje: "2026-06-01",
    esperado: {
      status: "projetada",
      data: "2027-01-01",
      dia_do_aviso: "2026-12-02",
      marco_km: 10_000,
      ritmo_km_por_dia: 3.3,
      limitada_pelo_prazo: true,
      ajustada_pelo_aviso: false,
    },
  },
  {
    nome: "BORDA cliente que roda muito: revisão em 17 dias não cai em aviso vencido",
    campos: { data_retirada: "2026-01-01", km_atual: "38000" },
    hoje: "2026-11-12",
    esperado: {
      status: "projetada",
      data: "2026-12-12",
      dia_do_aviso: "2026-11-12",
      marco_km: 40_000,
      ritmo_km_por_dia: 120.6,
      limitada_pelo_prazo: false,
      ajustada_pelo_aviso: true,
    },
  },
  {
    nome: "BORDA km menor que o anterior: não projeta, mantém a data e não cria ritmo negativo",
    campos: {
      data_retirada: "2026-01-01",
      km_da_ultima_revisao: 10_500,
      data_da_ultima_revisao: "2026-03-01",
      km_atual: 9_000,
      proxima_revisao: "2027-03-01",
    },
    hoje: "2026-05-01",
    esperado: {
      status: "km_sem_avanco",
      km_atual: 9_000,
      km_base: 10_500,
      data_mantida: "2027-03-01",
    },
  },
  {
    nome: "BORDA sem data de retirada: resposta explícita, nenhuma data inventada",
    campos: { km_atual: 8_000 },
    hoje: "2026-05-01",
    esperado: { status: "sem_data_de_retirada" },
  },
  {
    nome: "com revisão anterior: o marco seguinte é o de 20 mil (2027-05-27)",
    campos: {
      data_retirada: "2026-01-01",
      km_da_ultima_revisao: 10_000,
      data_da_ultima_revisao: "2026-06-01",
      km_atual: 12_500,
    },
    hoje: "2026-08-30",
    esperado: {
      status: "projetada",
      data: "2027-05-27",
      dia_do_aviso: "2027-04-27",
      marco_km: 20_000,
      km_base: 10_000,
      data_base: "2026-06-01",
      ritmo_km_por_dia: 27.8,
      limitada_pelo_prazo: false,
      ajustada_pelo_aviso: false,
    },
  },
  {
    nome: "km igual ao da base: sem ritmo, vence no prazo de 12 meses",
    campos: { data_retirada: "2026-02-10", km_atual: 0 },
    hoje: "2026-09-01",
    esperado: {
      status: "projetada",
      data: "2027-02-10",
      limitada_pelo_prazo: true,
      ritmo_km_por_dia: 0,
    },
  },
  {
    nome: "retirada e leitura no mesmo dia: sem ritmo (não divide por zero)",
    campos: { data_retirada: "2026-05-01", km_atual: 120 },
    hoje: "2026-05-01",
    esperado: { status: "sem_ritmo", motivo: "leitura_no_mesmo_dia" },
  },
  {
    nome: "retirada no futuro (data digitada errada): não projeta",
    campos: { data_retirada: "2026-12-01", km_atual: 120 },
    hoje: "2026-05-01",
    esperado: { status: "sem_ritmo", motivo: "data_base_no_futuro" },
  },
  {
    nome: "sem km no card: não projeta", 
    campos: { data_retirada: "2026-01-01" },
    hoje: "2026-05-01",
    esperado: { status: "sem_km" },
  },
  {
    nome: "a data já está no card: idempotente, nada a regravar",
    campos: { data_retirada: "2026-01-01", km_atual: "3000", proxima_revisao: "2026-10-28" },
    hoje: "2026-04-01",
    esperado: { status: "projetada", data: "2026-10-28", ja_gravada: true },
  },
];

describe("Calculation — case table (#4376)", () => {
  for (const caseLocal of TABLE) {
    it(caseLocal.nome, () => {
      const result = projectNextReview({
        config: config(),
        campos: caseLocal.campos,
        hoje: caseLocal.hoje,
      });
      const expected = caseLocal.esperado;
      expect(result.status).toBe(expected.status);
      for (const [keyLocal, value] of Object.entries(expected)) {
        expect({ [keyLocal]: (result as Record<string, unknown>)[keyLocal] }).toEqual({ [keyLocal]: value });
      }
    });
  }

  it("Pipeline interval governs milestones: 5,000 km projects 15 thousand, not 10 thousand", () => {
    const resultLocal = projectNextReview({
      config: config({ intervalo_km: 5_000 }),
      campos: { data_retirada: "2026-01-01", km_atual: 12_000 },
      hoje: "2026-04-01",
    });
    expect(resultLocal).toMatchObject({ status: "projetada", marco_km: 15_000 });
  });

  it("Configured pipeline deadline of 6 months can precede the mileage milestone", () => {
    const resultLocal2 = projectNextReview({
      config: config({ prazo_meses: 6 }),
      campos: { data_retirada: "2026-01-01", km_atual: 1_000 },
      hoje: "2026-04-01",
    });
    expect(resultLocal2).toMatchObject({ status: "projetada", data: "2026-07-01", limitada_pelo_prazo: true });
  });
});
