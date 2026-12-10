import { describe, expect, it } from "vitest";
import { z } from "zod";


const diasDeRetencao = (name: string, pattern: number, value: string | undefined) =>
  z.coerce
    .number()
    .int()
    .positive()
    .default(pattern)
    .catch(() => pattern)
    .parse(value);

describe("webhook file retention knob", () => {
  it("empty uses the default", () => {
    expect(diasDeRetencao("X", 7, undefined)).toBe(7);
  });

  it('"0" — the obvious attempt to shut down — falls into default instead of taking down the app', () => {
    expect(() => diasDeRetencao("X", 7, "0")).not.toThrow();
    expect(diasDeRetencao("X", 7, "0")).toBe(7);
  });

  it("text, negative and fractional fall into the default", () => {
    for (const v of ["abc", "-1", "3.5", ""]) {
      expect(diasDeRetencao("X", 90, v), `valor ${JSON.stringify(v)}`).toBe(90);
    }
  });

  it("valid value remains valid — the helper does not swallow what is good", () => {
    expect(diasDeRetencao("X", 7, "30")).toBe(30);
  });
});

describe("the real schema does not launch with an invalid value", () => {
  it("lib/env.ts uses the tolerant helper in both vars, not the schema that launches", async () => {
    const { readFileSync } = await import("node:fs");
    const source = readFileSync("lib/env.ts", "utf8");
    for (const name of ["WEBHOOK_LOG_BODY_RETENTION_DAYS", "WEBHOOK_LOG_ROW_RETENTION_DAYS"]) {
      const row = source.split("\n").find((l) => l.includes(`${name}:`));
      expect(row, `${name} precisa existir em lib/env.ts`).toBeTruthy();
      expect(row, `${name} não pode voltar ao schema que lança`).toContain("diasDeRetencao(");
    }
  });
});
