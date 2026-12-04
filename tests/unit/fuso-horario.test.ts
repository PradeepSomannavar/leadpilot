import { readFileSync } from "node:fs";

import { describe, expect, it } from "vitest";

import { availabilityScheduleSchema } from "@/lib/schemas/routing";
import { FUSOS_OFERECIDOS, FUSO_PADRAO, fusoValido } from "@/lib/tempo/fusos";

describe("spindle check", () => {
  it("accepts what the runtime knows how to use", () => {
    expect(fusoValido("America/Asuncion")).toBe(true);
    expect(fusoValido("America/Sao_Paulo")).toBe(true);
    expect(fusoValido("UTC")).toBe(true);
  });

  it("refuses the accent — the mistake that a Spanish speaker naturally makes", () => {
    expect(fusoValido("America/Asunción")).toBe(false);
  });

  it("refuses name without region and garbage", () => {
    expect(fusoValido("Asuncion")).toBe(false);
    expect(fusoValido("xyz")).toBe(false);
    expect(fusoValido("")).toBe(false);
  });

  it("ask RUNTIME, not a list of ours", () => {
    const source = readFileSync("lib/tempo/fusos.ts", "utf8");
    expect(source).toMatch(/new Intl\.DateTimeFormat/);
  });
});

describe("Every spindle offered is usable", () => {
  it("no line in the list knocks out whoever uses it", () => {


    for (const f of FUSOS_OFERECIDOS) {
      expect(fusoValido(f.codigo), f.codigo).toBe(true);
    }
  });

  it("Asunción is on the list — it is the hub of this country", () => {
    expect(FUSOS_OFERECIDOS.map((f) => f.codigo)).toContain("America/Asuncion");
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
    expect(source).toMatch(/FUSOS_OFERECIDOS\.map/);
    expect(source, "ainda é campo de texto").not.toMatch(/aria-label="Fuso horário IANA"\s*\n\s*\/>/);
  });

  it("and the attendant's agenda", () => {
    const source = readFileSync("app/app/team/_components/AttendantsClient.tsx", "utf8");
    expect(source).toMatch(/FUSOS_OFERECIDOS\.map/);
  });
});

describe("the spindles OFFERED — the list, not the standard", () => {
  it("offers Luanda, and the company's screen too", () => {
    expect(FUSOS_OFERECIDOS.map((f) => f.codigo)).toContain("Africa/Luanda");

    const form = readFileSync("app/app/settings/tenant/_form.tsx", "utf8");
    expect(form).toContain("FUSOS_OFERECIDOS.map(");
  });

  it("offers Lisbon, and the company and profile screens read the same list", () => {
    expect(FUSOS_OFERECIDOS.map((f) => f.codigo)).toContain("Europe/Lisbon");
    for (const file of ["app/app/settings/tenant/_form.tsx", "app/app/settings/profile/_form.tsx"]) {
      expect(readFileSync(file, "utf8"), file).toContain("FUSOS_OFERECIDOS.map(");
    }
  });

  it("and the standard for those who didn’t choose continues to be São Paulo", () => {
    expect(FUSO_PADRAO).toBe("America/Sao_Paulo");
  });
});
