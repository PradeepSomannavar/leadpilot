import { describe, expect, it } from "vitest";

import { calcularAjusteProporcional } from "./prorata";

const data = (s: string) => new Date(s);

describe("Calculate prorated adjustment", () => {
  it("Charges the difference for half the remaining paid period", () => {
    expect(calcularAjusteProporcional({
      precoAtualCents: 9_669,
      precoNovoCents: 29_669,
      periodoPagoDesde: data("2026-10-01T00:00:00Z"),
      proximoVencimento: data("2026-11-01T00:00:00Z"),
      agora: data("2026-10-16T12:00:00Z"),
    })).toBe(10_000);
  });

  it("Does not charge on downgrade or after the paid period ends", () => {
    const base = {
      periodoPagoDesde: data("2026-10-01T00:00:00Z"),
      proximoVencimento: data("2026-11-01T00:00:00Z"),
      agora: data("2026-11-02T00:00:00Z"),
    };
    expect(calcularAjusteProporcional({ ...base, precoAtualCents: 29_669, precoNovoCents: 9_669 })).toBe(0);
    expect(calcularAjusteProporcional({ ...base, precoAtualCents: 9_669, precoNovoCents: 29_669 })).toBe(0);
  });

  it("Invents no amount before the provider supplies the paid period", () => {
    expect(calcularAjusteProporcional({
      precoAtualCents: 9_669,
      precoNovoCents: 29_669,
      periodoPagoDesde: null,
      proximoVencimento: data("2026-11-01T00:00:00Z"),
      agora: data("2026-10-16T00:00:00Z"),
    })).toBeNull();
  });
});

describe("calcularAjusteProporcional — provider minimum", () => {
  const base = { periodoPagoDesde: data("2026-10-01T00:00:00Z"), proximoVencimento: data("2026-11-01T00:00:00Z") };
  it("An adjustment below R$ 5,00 becomes 0 and schedules upgrade instead of a rejected provider call", () => {
    expect(calcularAjusteProporcional({ ...base, precoAtualCents: 4_990, precoNovoCents: 9_990, agora: data("2026-10-31T18:00:00Z") })).toBe(0);
  });
  it("Control: R$ 5,00 and above is charged", () => {
    expect(calcularAjusteProporcional({ ...base, precoAtualCents: 0, precoNovoCents: 1_000, agora: data("2026-10-16T12:00:00Z") })).toBe(500);
  });
});
