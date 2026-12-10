import { describe, expect, it, vi } from "vitest";

import { renderNow, localLabel } from "@/lib/time/now";
import { DEFAULT_TIME_ZONE } from "@/lib/time/time-zones";
import { organizationTimeZone } from "@/lib/agent-engine/agent/org-time-zone";


const INSTANT = new Date("2026-09-04T03:30:00Z");

describe("renderNow — the block that tells the model what time it is", () => {
  it("gives the day of the week in full, the local date and time", () => {
    const block = renderNow(INSTANT, "America/Sao_Paulo");

    expect(block).toContain("## Agora");
    expect(block).toContain("sexta-feira, 04/09/2026, 00:30 (America/Sao_Paulo)");
  });

  it("THE TIME CHANGES THE DAY — the same moment is Thursday in Manaus and Friday in São Paulo", () => {


    const sp = renderNow(INSTANT, "America/Sao_Paulo");
    const manaus = renderNow(INSTANT, "America/Manaus");

    expect(sp).toContain("sexta-feira, 04/09/2026, 00:30");
    expect(manaus).toContain("quinta-feira, 03/09/2026, 23:30");
    expect(sp).not.toEqual(manaus);
  });

  it("delivers the absolute instant in the format that the tools demand back", () => {
    expect(renderNow(INSTANT, "America/Sao_Paulo")).toContain(
      "instante_absoluto: 2026-09-04T03:30:00.000Z",
    );
  });

  it("Invalid spindle DOES NOT drop shift — degrades to default", () => {
    expect(() => renderNow(INSTANT, "America/Asunción")).not.toThrow();
    const withPattern = renderNow(INSTANT, DEFAULT_TIME_ZONE);
    expect(renderNow(INSTANT, "America/Asunción")).toBe(withPattern);
    expect(renderNow(INSTANT, "")).toBe(withPattern);
  });

  it("does not mention internal tool — the block enters the prompt every turn", () => {
    const block = renderNow(INSTANT, "America/Sao_Paulo");
    for (const name of ["update_lead_state", "save_lead_note", "send_message", "crm_"]) {
      expect(block).not.toContain(name);
    }
  });
});


function databaseThatReturns(timezone: string | null | undefined) {
  return {
    query: vi.fn().mockResolvedValue({ rows: timezone === undefined ? [] : [{ timezone }] }),
  } as never;
}

describe("organizationTimeZone — where does the fuso come from, and what happens when it is no good", () => {
  it("uses the organization column", async () => {
    expect(await organizationTimeZone(databaseThatReturns("America/Manaus"), "org-1")).toBe(
      "America/Manaus",
    );
  });

  it("value that Intl refuses becomes the default, and the reason goes to the log", async () => {
    const log = { info: vi.fn(), warn: vi.fn(), error: vi.fn() };

    expect(await organizationTimeZone(databaseThatReturns("America/Asunción"), "org-1", log)).toBe(
      DEFAULT_TIME_ZONE,
    );


    expect(log.warn).toHaveBeenCalledTimes(1);
    expect(log.warn.mock.calls[0]?.[1]).toMatchObject({ fuso_recusado: "America/Asunción" });
  });

  it("organization without a row, or with an empty column, falls into the pattern without launching", async () => {
    expect(await organizationTimeZone(databaseThatReturns(undefined), "org-1")).toBe(DEFAULT_TIME_ZONE);
    expect(await organizationTimeZone(databaseThatReturns(null), "org-1")).toBe(DEFAULT_TIME_ZONE);
    expect(await organizationTimeZone(databaseThatReturns("   "), "org-1")).toBe(DEFAULT_TIME_ZONE);
  });

  it("OPEN FAIL: bank out of air does not overturn the shift", async () => {


    const log = { info: vi.fn(), warn: vi.fn(), error: vi.fn() };
    const databaseBroken = {
      query: vi.fn().mockRejectedValue(new Error('relation "organizations" does not exist')),
    } as never;

    expect(await organizationTimeZone(databaseBroken, "org-1", log)).toBe(DEFAULT_TIME_ZONE);
    expect(log.warn).toHaveBeenCalledTimes(1);
  });
});

describe("labelLocal — the time that the agent OFFERS to the person", () => {
  it("put the day of the week and the time on the wall of that zone", () => {

    expect(localLabel(new Date("2026-09-04T17:00:00Z"), "America/Sao_Paulo")).toBe(
      "sexta-feira 04/09 às 14:00",
    );
  });

  it("the SPINDLE CHANGES THE LABEL — it is the control that rejects the raw ISO", () => {
    const instant = new Date("2026-09-04T03:30:00Z");
    expect(localLabel(instant, "America/Sao_Paulo")).toBe("sexta-feira 04/09 às 00:30");
    expect(localLabel(instant, "America/Manaus")).toBe("quinta-feira 03/09 às 23:30");
  });

  it("It doesn’t take a year or a technical moment — that’s from the shift block, not from each schedule", () => {

    const r = localLabel(new Date("2026-09-04T17:00:00Z"), "America/Sao_Paulo");
    expect(r).not.toContain("2026");
    expect(r).not.toContain("instante_absoluto");
  });

  it("Invalid time zone degrades rather than drops the time list", () => {
    expect(() => localLabel(new Date("2026-09-04T17:00:00Z"), "America/Asunción")).not.toThrow();
  });
});
