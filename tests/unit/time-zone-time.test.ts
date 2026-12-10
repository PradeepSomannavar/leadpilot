import { readFileSync } from "node:fs";

import { describe, expect, it } from "vitest";

import { availabilityScheduleSchema } from "@/lib/schemas/routing";
import { OFFERED_TIME_ZONES, DEFAULT_TIME_ZONE, validTimeZone } from "@/lib/time/time-zones";

describe("spindle check", () => {
  it("accepts what the runtime knows how to use", () => {
    expect(validTimeZone("America/Asuncion")).toBe(true);
    expect(validTimeZone("America/Sao_Paulo")).toBe(true);
    expect(validTimeZone("UTC")).toBe(true);
  });

  it("refuses the accent — the mistake that a Spanish speaker naturally makes", () => {
    expect(validTimeZone("America/Asunción")).toBe(false);
  });

  it("refuses name without region and garbage", () => {
    expect(validTimeZone("Asuncion")).toBe(false);
    expect(validTimeZone("xyz")).toBe(false);
    expect(validTimeZone("")).toBe(false);
  });

  it("ask RUNTIME, not a list of ours", () => {
    const source = readFileSync("lib/time/time-zones.ts", "utf8");
    expect(source).toMatch(/new Intl\.DateTimeFormat/);
  });
});

describe("Every spindle offered is usable", () => {
  it("no line in the list knocks out whoever uses it", () => {


    for (const f of OFFERED_TIME_ZONES) {
      expect(validTimeZone(f.codigo), f.codigo).toBe(true);
    }
  });

  it("Asunción is on the list — it is the hub of this country", () => {
    expect(OFFERED_TIME_ZONES.map((f) => f.codigo)).toContain("America/Asuncion");
  });
});

describe("the attendant's calendar rejects an invalid time zone", () => {
  it("refuses, rather than saving and breaking the routing later", () => {
    const r = availabilityScheduleSchema.safeParse({
      timezone: "America/Asunción",
      windows: [],
    });
    expect(r.success).toBe(false);
  });

  it("accept the valid", () => {
    const r = availabilityScheduleSchema.safeParse({
      timezone: "America/Asuncion",
      windows: [],
    });
    expect(r.success).toBe(true);
  });

  it("without a spindle, it continues to fall into the pattern — it does not become an error", () => {


    const r = availabilityScheduleSchema.safeParse({ windows: [] });
    expect(r.success).toBe(true);
  });
});

describe("screens OFFER instead of asking to type", () => {
  it("the anti-ban panel", () => {
    const source = readFileSync("components/connections/AntiBanSheet.tsx", "utf8");
    expect(source).toMatch(/OFFERED_TIME_ZONES\.map/);
    expect(source, "ainda é campo de texto").not.toMatch(/aria-label="Fuso horário IANA"\s*\n\s*\/>/);
  });

  it("and the attendant's agenda", () => {
    const source = readFileSync("app/app/team/_components/AttendantsClient.tsx", "utf8");
    expect(source).toMatch(/OFFERED_TIME_ZONES\.map/);
  });
});

describe("the spindles OFFERED — the list, not the standard", () => {
  it("offers Luanda, and the company's screen too", () => {
    expect(OFFERED_TIME_ZONES.map((f) => f.codigo)).toContain("Africa/Luanda");

    const form = readFileSync("app/app/settings/tenant/_form.tsx", "utf8");
    expect(form).toContain("OFFERED_TIME_ZONES.map(");
  });

  it("offers Lisbon, and the company and profile screens read the same list", () => {
    expect(OFFERED_TIME_ZONES.map((f) => f.codigo)).toContain("Europe/Lisbon");
    for (const file of ["app/app/settings/tenant/_form.tsx", "app/app/settings/profile/_form.tsx"]) {
      expect(readFileSync(file, "utf8"), file).toContain("OFFERED_TIME_ZONES.map(");
    }
  });

  it("and the standard for those who didn’t choose continues to be São Paulo", () => {
    expect(DEFAULT_TIME_ZONE).toBe("America/Sao_Paulo");
  });
});
