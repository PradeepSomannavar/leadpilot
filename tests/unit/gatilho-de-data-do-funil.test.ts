import { describe, expect, it } from "vitest";

import { localDay, isSweepTime } from "@/lib/automation/cron-de-data";
import {
  matchesDate,
  triggerKey,
  dateTriggerConfig,
  targetDay,
  notTriggered,
  addDays,
  MAX_DAYS,
  MIN_DAYS,
  GATILHO_DE_DATA_DO_FUNIL,
} from "@/lib/automation/gatilho-de-data-do-funil";

describe("the funnel date trigger", () => {
  it("is the name that the rest of the product looks for", () => {
    expect(GATILHO_DE_DATA_DO_FUNIL).toBe("lead.date_field_due");
  });

  it("adds and subtracts days on the calendar, without a time zone in between", () => {

    expect(addDays("2026-10-10", -240)).toBe("2026-02-12");
    expect(addDays("2026-02-12", 240)).toBe("2026-10-10");
    expect(addDays("2026-10-10", 60)).toBe("2026-12-09");
    expect(addDays("2026-03-01", -1)).toBe("2026-02-28");
    expect(addDays("2026-01-01", 0)).toBe("2026-01-01");
  });
});

describe("the case of the studio", () => {
  const matching = "2026-10-10";

  it("240 days in advance, and only on that day", () => {

    const dayDoNotice = "2026-02-12";
    expect(matchesDate(matching, dayDoNotice, 240)).toBe(true);

    expect(matchesDate(matching, "2026-02-11", 240)).toBe(false);
    expect(matchesDate(matching, "2026-02-13", 240)).toBe(false);
  });

  it("60 days before is another rule, in the SAME date/lead pair", () => {
    const dayDoNotice = "2026-08-11";
    expect(matchesDate(matching, dayDoNotice, 60)).toBe(true);

    expect(matchesDate(matching, dayDoNotice, 240)).toBe(false);
  });

  it("confirmation after the wedding is the same `dias`, with changed sign", () => {
    expect(matchesDate(matching, "2026-12-09", -60)).toBe(true);
    expect(matchesDate(matching, "2026-12-09", 60)).toBe(false);
  });

  it("today + N is the day that cron is chasing", () => {
    expect(targetDay("2026-02-12", 240)).toBe(matching);
    expect(targetDay("2026-10-10", 0)).toBe(matching);

    expect(targetDay("2026-10-10", -60)).toBe("2026-08-11");
    expect(targetDay("2026-12-09", -60)).toBe(matching);
  });

  it("zero is the day of the date itself", () => {
    expect(matchesDate(matching, matching, 0)).toBe(true);
    expect(matchesDate(matching, "2026-10-11", 0)).toBe(false);
  });
});

describe("what the lead date can be", () => {
  it("accepts the ISO that the form records, the timestamp and dd/mm/yyyy", () => {
    expect(matchesDate("2026-10-10", "2026-10-10", 0)).toBe(true);
    expect(matchesDate("2026-10-10T00:00:00.000Z", "2026-10-10", 0)).toBe(true);

    expect(matchesDate("10/10/2026", "2026-10-10", 0)).toBe(true);
  });

  it("empty, null or garbage field does not match anything", () => {
    for (const value of ["", "   ", null, undefined, "sem data", "2026-13-45", "10/2026"]) {
      expect(matchesDate(value, "2026-10-10", 0)).toBe(false);
    }
  });
});

describe("N is signed", () => {
  it("negative looks at AFTER date", () => {
    expect(matchesDate("2026-05-04", "2026-05-07", -3)).toBe(true);
    expect(matchesDate("2026-05-04", "2026-05-04", -3)).toBe(false);
    expect(matchesDate("2026-05-04", "2026-05-01", -3)).toBe(false);
  });

  it("the ten-year limit for each side bars the absurdity", () => {
    expect(dateTriggerConfig({ pipeline_id: "p", campo: "c", dias: MIN_DAYS })).not.toBeNull();
    expect(dateTriggerConfig({ pipeline_id: "p", campo: "c", dias: MAX_DAYS })).not.toBeNull();
    expect(dateTriggerConfig({ pipeline_id: "p", campo: "c", dias: MIN_DAYS - 1 })).toBeNull();
    expect(dateTriggerConfig({ pipeline_id: "p", campo: "c", dias: MAX_DAYS + 1 })).toBeNull();
  });
});

describe("the axis is that of the organization", () => {
  const instant = new Date("2026-05-04T12:00:00Z");

  it("the local day is that of the organization, not the server", () => {
    expect(localDay(instant, "America/Sao_Paulo")).toBe("2026-05-04");
    expect(localDay(instant, "Asia/Tokyo")).toBe("2026-05-04");

    expect(localDay(new Date("2026-05-05T02:00:00Z"), "America/Sao_Paulo")).toBe("2026-05-04");
    expect(localDay(new Date("2026-05-05T02:00:00Z"), "Asia/Tokyo")).toBe("2026-05-05");
  });

  it("the scan only takes effect at 9am from whoever sends the event", () => {
    expect(isSweepTime(instant, "America/Sao_Paulo")).toBe(true);
    expect(isSweepTime(new Date("2026-05-04T13:00:00Z"), "America/Sao_Paulo")).toBe(false);

    expect(isSweepTime(instant, "Asia/Tokyo")).toBe(false);
  });
});

describe("once per lead, per rule", () => {
  it("the key separates the rule from the lead", () => {
    expect(triggerKey("r1", "l1")).toBe("r1:l1");
    expect(triggerKey("r1", "l1")).not.toBe(triggerKey("r2", "l1"));
    expect(triggerKey("r1", "l1")).not.toBe(triggerKey("r1", "l2"));
  });

  it("the next day does not repeat — target date has changed", () => {
    const matching = "2026-10-10";
    const dayDoNotice = "2026-02-12";
    expect(matchesDate(matching, dayDoNotice, 240)).toBe(true);
    expect(matchesDate(matching, addDays(dayDoNotice, 1), 240)).toBe(false);
  });

  it("not even in the same round, if cron runs again", () => {
    const alreadyEmitted = new Set([triggerKey("r1", "l1")]);

    expect(notTriggered(["l1", "l2", "l3"], alreadyEmitted, "r1")).toEqual(["l2", "l3"]);
    expect(notTriggered(["l1"], new Set([triggerKey("r1", "l1")]), "r1")).toEqual([]);
  });

  it("another rule does not block the same lead", () => {
    const alreadyEmitted = new Set([triggerKey("r2", "l1")]);
    expect(notTriggered(["l1"], alreadyEmitted, "r1")).toEqual(["l1"]);
  });
});

describe("the configuration that the rule stores", () => {
  const validates = { pipeline_id: "funil-1", campo: "data_do_casamento", dias: -240 };

  it("requires the funnel AND the field — the field belongs to a funnel", () => {
    expect(dateTriggerConfig(validates)).toEqual(validates);
    expect(dateTriggerConfig({ campo: "data_do_casamento", dias: -240 })).toBeNull();
    expect(dateTriggerConfig({ pipeline_id: "funil-1", dias: -240 })).toBeNull();
    expect(dateTriggerConfig({ pipeline_id: "funil-1", campo: "  ", dias: -240 })).toBeNull();
    expect(dateTriggerConfig({})).toBeNull();
    expect(dateTriggerConfig(null)).toBeNull();
    expect(dateTriggerConfig("{}")).toBeNull();
  });

  it("`dias` is integer — form string does not pass by accident", () => {
    expect(dateTriggerConfig({ ...validates, dias: "-240" })).toBeNull();
    expect(dateTriggerConfig({ ...validates, dias: 1.5 })).toBeNull();
    expect(dateTriggerConfig({ ...validates, dias: Number.NaN })).toBeNull();
  });
});
