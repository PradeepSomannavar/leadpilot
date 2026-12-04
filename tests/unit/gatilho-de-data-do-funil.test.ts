import { describe, expect, it } from "vitest";

import { diaLocal, eHoraDaVarredura } from "@/lib/automation/cron-de-data";
import {
  casaNaData,
  chaveDeDisparo,
  configDoGatilhoDeData,
  diaAlvo,
  naoDisparados,
  somarDias,
  DIAS_MAX,
  DIAS_MIN,
  GATILHO_DE_DATA_DO_FUNIL,
} from "@/lib/automation/gatilho-de-data-do-funil";

describe("the funnel date trigger", () => {
  it("is the name that the rest of the product looks for", () => {
    expect(GATILHO_DE_DATA_DO_FUNIL).toBe("lead.date_field_due");
  });

  it("adds and subtracts days on the calendar, without a time zone in between", () => {

    expect(somarDias("2026-10-10", -240)).toBe("2026-02-12");
    expect(somarDias("2026-02-12", 240)).toBe("2026-10-10");
    expect(somarDias("2026-10-10", 60)).toBe("2026-12-09");
    expect(somarDias("2026-03-01", -1)).toBe("2026-02-28");
    expect(somarDias("2026-01-01", 0)).toBe("2026-01-01");
  });
});

describe("the case of the studio", () => {
  const matching = "2026-10-10";

  it("240 days in advance, and only on that day", () => {

    const dayDoNotice = "2026-02-12";
    expect(casaNaData(matching, dayDoNotice, 240)).toBe(true);

    expect(casaNaData(matching, "2026-02-11", 240)).toBe(false);
    expect(casaNaData(matching, "2026-02-13", 240)).toBe(false);
  });

  it("60 days before is another rule, in the SAME date/lead pair", () => {
    const dayDoNotice = "2026-08-11";
    expect(casaNaData(matching, dayDoNotice, 60)).toBe(true);

    expect(casaNaData(matching, dayDoNotice, 240)).toBe(false);
  });

  it("confirmation after the wedding is the same `dias`, with changed sign", () => {
    expect(casaNaData(matching, "2026-12-09", -60)).toBe(true);
    expect(casaNaData(matching, "2026-12-09", 60)).toBe(false);
  });

  it("today + N is the day that cron is chasing", () => {
    expect(diaAlvo("2026-02-12", 240)).toBe(matching);
    expect(diaAlvo("2026-10-10", 0)).toBe(matching);

    expect(diaAlvo("2026-10-10", -60)).toBe("2026-08-11");
    expect(diaAlvo("2026-12-09", -60)).toBe(matching);
  });

  it("zero is the day of the date itself", () => {
    expect(casaNaData(matching, matching, 0)).toBe(true);
    expect(casaNaData(matching, "2026-10-11", 0)).toBe(false);
  });
});

describe("what the lead date can be", () => {
  it("accepts the ISO that the form records, the timestamp and dd/mm/yyyy", () => {
    expect(casaNaData("2026-10-10", "2026-10-10", 0)).toBe(true);
    expect(casaNaData("2026-10-10T00:00:00.000Z", "2026-10-10", 0)).toBe(true);

    expect(casaNaData("10/10/2026", "2026-10-10", 0)).toBe(true);
  });

  it("empty, null or garbage field does not match anything", () => {
    for (const value of ["", "   ", null, undefined, "sem data", "2026-13-45", "10/2026"]) {
      expect(casaNaData(value, "2026-10-10", 0)).toBe(false);
    }
  });
});

describe("N is signed", () => {
  it("negative looks at AFTER date", () => {
    expect(casaNaData("2026-05-04", "2026-05-07", -3)).toBe(true);
    expect(casaNaData("2026-05-04", "2026-05-04", -3)).toBe(false);
    expect(casaNaData("2026-05-04", "2026-05-01", -3)).toBe(false);
  });

  it("the ten-year limit for each side bars the absurdity", () => {
    expect(configDoGatilhoDeData({ pipeline_id: "p", campo: "c", dias: DIAS_MIN })).not.toBeNull();
    expect(configDoGatilhoDeData({ pipeline_id: "p", campo: "c", dias: DIAS_MAX })).not.toBeNull();
    expect(configDoGatilhoDeData({ pipeline_id: "p", campo: "c", dias: DIAS_MIN - 1 })).toBeNull();
    expect(configDoGatilhoDeData({ pipeline_id: "p", campo: "c", dias: DIAS_MAX + 1 })).toBeNull();
  });
});

describe("the axis is that of the organization", () => {
  const instant = new Date("2026-05-04T12:00:00Z");

  it("the local day is that of the organization, not the server", () => {
    expect(diaLocal(instant, "America/Sao_Paulo")).toBe("2026-05-04");
    expect(diaLocal(instant, "Asia/Tokyo")).toBe("2026-05-04");

    expect(diaLocal(new Date("2026-05-05T02:00:00Z"), "America/Sao_Paulo")).toBe("2026-05-04");
    expect(diaLocal(new Date("2026-05-05T02:00:00Z"), "Asia/Tokyo")).toBe("2026-05-05");
  });

  it("the scan only takes effect at 9am from whoever sends the event", () => {
    expect(eHoraDaVarredura(instant, "America/Sao_Paulo")).toBe(true);
    expect(eHoraDaVarredura(new Date("2026-05-04T13:00:00Z"), "America/Sao_Paulo")).toBe(false);

    expect(eHoraDaVarredura(instant, "Asia/Tokyo")).toBe(false);
  });
});

describe("once per lead, per rule", () => {
  it("the key separates the rule from the lead", () => {
    expect(chaveDeDisparo("r1", "l1")).toBe("r1:l1");
    expect(chaveDeDisparo("r1", "l1")).not.toBe(chaveDeDisparo("r2", "l1"));
    expect(chaveDeDisparo("r1", "l1")).not.toBe(chaveDeDisparo("r1", "l2"));
  });

  it("the next day does not repeat — target date has changed", () => {
    const matching = "2026-10-10";
    const dayDoNotice = "2026-02-12";
    expect(casaNaData(matching, dayDoNotice, 240)).toBe(true);
    expect(casaNaData(matching, somarDias(dayDoNotice, 1), 240)).toBe(false);
  });

  it("not even in the same round, if cron runs again", () => {
    const alreadyEmitted = new Set([chaveDeDisparo("r1", "l1")]);

    expect(naoDisparados(["l1", "l2", "l3"], alreadyEmitted, "r1")).toEqual(["l2", "l3"]);
    expect(naoDisparados(["l1"], new Set([chaveDeDisparo("r1", "l1")]), "r1")).toEqual([]);
  });

  it("another rule does not block the same lead", () => {
    const alreadyEmitted = new Set([chaveDeDisparo("r2", "l1")]);
    expect(naoDisparados(["l1"], alreadyEmitted, "r1")).toEqual(["l1"]);
  });
});

describe("the configuration that the rule stores", () => {
  const validates = { pipeline_id: "funil-1", campo: "data_do_casamento", dias: -240 };

  it("requires the funnel AND the field — the field belongs to a funnel", () => {
    expect(configDoGatilhoDeData(validates)).toEqual(validates);
    expect(configDoGatilhoDeData({ campo: "data_do_casamento", dias: -240 })).toBeNull();
    expect(configDoGatilhoDeData({ pipeline_id: "funil-1", dias: -240 })).toBeNull();
    expect(configDoGatilhoDeData({ pipeline_id: "funil-1", campo: "  ", dias: -240 })).toBeNull();
    expect(configDoGatilhoDeData({})).toBeNull();
    expect(configDoGatilhoDeData(null)).toBeNull();
    expect(configDoGatilhoDeData("{}")).toBeNull();
  });

  it("`dias` is integer — form string does not pass by accident", () => {
    expect(configDoGatilhoDeData({ ...validates, dias: "-240" })).toBeNull();
    expect(configDoGatilhoDeData({ ...validates, dias: 1.5 })).toBeNull();
    expect(configDoGatilhoDeData({ ...validates, dias: Number.NaN })).toBeNull();
  });
});
