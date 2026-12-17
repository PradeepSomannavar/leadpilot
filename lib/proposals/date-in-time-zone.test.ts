import { describe, expect, it, vi } from "vitest";
import type { SupabaseClient } from "@supabase/supabase-js";
import { isoDateInTimeZone, yearInTimeZone, addDaysInTimeZone, organizationTimeZone } from "./date-in-time-zone";

describe("dataIsoNoFuso (pura)", () => {
  it("23h59 of 31/12 in UTC still é 01/01 in Lisboa (mesma virada of ano, fuso diferente)", () => {


    const instant = new Date("2026-01-01T01:30:00Z");
    expect(isoDateInTimeZone(instant, "America/Sao_Paulo")).toBe("2025-12-31");
    expect(isoDateInTimeZone(instant, "UTC")).toBe("2026-01-01");
  });

  it("fuso inválido/vazio: degrada for FUSO_PADRAO, NEVER lançthe", () => {
    const instant = new Date("2026-06-15T12:00:00Z");
    expect(() => isoDateInTimeZone(instant, "Nao/Existe")).not.toThrow();
  });
});

describe("anoNoFuso (pura)", () => {
  it("virada of ano: the ano muda in the fuso, same instante in UTC still é the ano anterior", () => {
    const instant = new Date("2027-01-01T01:30:00Z");
    expect(yearInTimeZone(instant, "America/Sao_Paulo")).toBe(2026);
    expect(yearInTimeZone(instant, "UTC")).toBe(2027);
  });
});

describe("somarDiasNoFuso (pura)", () => {
  it("soma N days and returns the data in the fuso pedido", () => {
    const instant = new Date("2026-01-01T12:00:00Z");
    expect(addDaysInTimeZone(instant, 15, "America/Sao_Paulo")).toBe("2026-01-16");
  });

  it.each([
    ["entrada do horário de verão", "2026-03-28T23:30:00Z", 1, "2026-03-29"],
    ["saída do horário de verão", "2026-10-25T00:30:00+01:00", 1, "2026-10-26"],
    ["validade de 15 dias na entrada", "2026-03-14T23:30:00Z", 15, "2026-03-29"],
    ["validade de 15 dias na saída", "2026-10-11T00:30:00+01:00", 15, "2026-10-26"],
  ])("conta dias de calendário na %s", (_case, iso, days, expected) => {


    expect(addDaysInTimeZone(new Date(iso), days, "Europe/Lisbon")).toBe(expected);
  });

  it.each([
    ["America/Sao_Paulo", "2026-03-14T23:30:00-03:00", 15, "2026-03-29"],
    ["Europe/Lisbon", "2026-01-01T12:00:00Z", 15, "2026-01-16"],
    ["Nao/Existe", "2026-03-14T23:30:00-03:00", 15, "2026-03-29"],
    ["America/Sao_Paulo", "2027-01-01T01:30:00Z", 1, "2027-01-01"],
    ["Europe/Lisbon", "2028-02-28T12:00:00Z", 1, "2028-02-29"],
  ])("preserva o calendário de %s a partir de %s", (timezone, iso, days, expected) => {
    expect(addDaysInTimeZone(new Date(iso), days, timezone)).toBe(expected);
  });
});

describe("fusoDaOrganizacao", () => {
  it("lê organizations.timezone and valida with fusoUtilizavel (degrada in fuso torto)", async () => {
    const chain = {
      select: vi.fn(function (this: typeof chain) { return this; }),
      eq: vi.fn(function (this: typeof chain) { return this; }),
      maybeSingle: vi.fn(async () => ({ data: { timezone: "Europe/Lisbon" }, error: null })),
    };
    const db = { from: vi.fn(() => chain) } as unknown as SupabaseClient;
    expect(await organizationTimeZone(db, "org-1")).toBe("Europe/Lisbon");
  });

  it("timezone nula/torta or error of reading: cai in the padrãthe, NEVER lançthe", async () => {
    const chain = {
      select: vi.fn(function (this: typeof chain) { return this; }),
      eq: vi.fn(function (this: typeof chain) { return this; }),
      maybeSingle: vi.fn(async () => ({ data: { timezone: "São Paulo" }, error: null })),
    };
    const db = { from: vi.fn(() => chain) } as unknown as SupabaseClient;
    expect(await organizationTimeZone(db, "org-1")).toBe("America/Sao_Paulo");
  });
});
