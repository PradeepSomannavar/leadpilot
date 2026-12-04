import { describe, expect, it } from "vitest";

import { formatarValorComModificadorDeData } from "@/lib/i18n/data-na-mensagem";

const PT = { idioma: "pt-BR", fuso: "America/Sao_Paulo" };
const ES = { idioma: "es", fuso: "America/Sao_Paulo" };
const EN = { idioma: "en-US", fuso: "America/Sao_Paulo" };

describe("field order by language", () => {
  it("pt-BR/es use day-before-month; en-US uses month-before-day", () => {
    expect(formatarValorComModificadorDeData("2026-11-16", "data", PT)).toBe("11/16/2026");
    expect(formatarValorComModificadorDeData("2026-11-16", "data", ES)).toBe("11/16/2026");
    expect(formatarValorComModificadorDeData("2026-11-16", "data", EN)).toBe("11/16/2026");
  });

  it("unsupported languages default without throwing", () => {
    expect(
      formatarValorComModificadorDeData("2026-11-16", "data", { idioma: "klingon", fuso: "UTC" }),
    ).toBe("11/16/2026");
    expect(formatarValorComModificadorDeData("2026-11-16", "data", { idioma: "", fuso: "UTC" })).toBe(
      "11/16/2026",
    );
  });
});

describe("explicit format", () => {
  it("accepts slash, hyphen and dot separators", () => {
    expect(formatarValorComModificadorDeData("2026-11-16", "data:dd/mm/aaaa", PT)).toBe("16/11/2026");
    expect(formatarValorComModificadorDeData("2026-11-16", "data:dd-mm-aaaa", PT)).toBe("16-11-2026");
    expect(formatarValorComModificadorDeData("2026-11-16", "data:dd.mm.aaaa", PT)).toBe("16.11.2026");
    expect(formatarValorComModificadorDeData("2026-11-16", "data:aaaa-mm-dd", PT)).toBe("2026-11-16");
  });

  it("never mixes separators within a format", () => {
    expect(formatarValorComModificadorDeData("2026-11-16", "data:dd/mm-aaaa", PT)).toBe("2026-11-16");
  });

  it("unknown formats return original values", () => {
    expect(formatarValorComModificadorDeData("2026-11-16", "data:xx/yy", PT)).toBe("2026-11-16");
    expect(formatarValorComModificadorDeData("2026-11-16", "data:mm/mm/aaaa", PT)).toBe("2026-11-16");
  });

  it("nondate modifiers perform no formatting", () => {
    expect(formatarValorComModificadorDeData("2026-11-16", "maiusculo", PT)).toBe("2026-11-16");
  });
});

describe("non-ISO date values", () => {
  it.each(["amanhã", "16/11/2026", "16-11-2026", "", "  ", "2026-11", "2026-02-31", "2026-13-01"])(
    "%s remains unchanged",
    (value) => {
      expect(formatarValorComModificadorDeData(value, "data", PT)).toBe(value);
    },
  );
});

describe("organization time zone", () => {
  it("São Paulo 23:30 is PREVIOUS UTC day; organization zone wins", () => {
    const instant = "2026-11-17T02:30:00Z";
    expect(formatarValorComModificadorDeData(instant, "data", PT)).toBe("11/16/2026");
    expect(formatarValorComModificadorDeData(instant, "data", { ...PT, fuso: "UTC" })).toBe(
      "11/17/2026",
    );
  });

  it("respects offsets written in values", () => {
    expect(formatarValorComModificadorDeData("2026-11-16T23:30:00-03:00", "data", PT)).toBe(
      "11/16/2026",
    );
  });

  it("wall-clock times without zones retain calendar day", () => {
    expect(formatarValorComModificadorDeData("2026-11-16T12:00:00", "data", PT)).toBe("11/16/2026");
  });

  it("invalid time zones degrade to default without crashing messages", () => {
    expect(
      formatarValorComModificadorDeData("2026-11-17T02:30:00Z", "data", {
        idioma: "pt-BR",
        fuso: "America/São_Paulo",
      }),
    ).toBe("11/16/2026");
  });

  it("seconds and fractional seconds remain readable", () => {
    expect(formatarValorComModificadorDeData("2026-11-16T12:00:00.123Z", "data", PT)).toBe(
      "11/16/2026",
    );
  });
});
