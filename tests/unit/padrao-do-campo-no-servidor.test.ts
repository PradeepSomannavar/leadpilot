import { execFileSync } from "node:child_process";
import { readFileSync } from "node:fs";

import { describe, expect, it } from "vitest";

import { validaPadraoDoCampo } from "@/lib/leads/padrao-do-campo";
import { testaComPrazo } from "@/lib/leads/padrao-do-campo-no-servidor";

const SLOW = "^(a+)+$";
const TEXT_SLOW = `${"a".repeat(26)}!`;

describe("pattern checking on the server", () => {
  it("the pattern that does not finish within the deadline closes as invalid, without holding the process", () => {
    const start = performance.now();
    const verdict = validaPadraoDoCampo({ key: "k", padrao: SLOW }, TEXT_SLOW, testaComPrazo);
    const gasto = performance.now() - start;

    expect(verdict).toEqual({ ok: false, motivo: "padrao_invalido" });
    expect(gasto, "a conferência passou do prazo").toBeLessThan(1000);
  });

  it("the common pattern matches direct `test`", () => {
    const def = { key: "idades", padrao: "^\\d{1,2}(,\\d{1,2})*$" };
    expect(validaPadraoDoCampo(def, "2,9", testaComPrazo)).toEqual({ ok: true });
    expect(validaPadraoDoCampo(def, "dois", testaComPrazo)).toEqual({
      ok: false,
      motivo: "fora_do_padrao",
    });
    expect(testaComPrazo(/^[A-Z0-9]{6}$/, "ABC123")).toBe(true);
  });

  it("every writer on the server checks the deadline", () => {
    const callers = execFileSync(
      "git",
      ["grep", "-l", "recusasDePadrao(", "--", "app", "lib", ":!*.test.ts", ":!*.test.tsx"],
      { encoding: "utf8" },
    )
      .split("\n")
      .filter((file) => file && file !== "lib/leads/padrao-do-campo.ts");


    expect(callers).toEqual(
      expect.arrayContaining([
        "app/api/v1/contacts/_handler.ts",
        "app/api/v1/leads/_handler.ts",
        "lib/mcp/conferencia-de-campos.ts",
      ]),
    );
    for (const file of callers) {
      const source = readFileSync(file, "utf8");
      const calls = source.match(/recusasDePadrao\([^;]*?\);/gs) ?? [];
      expect(calls.length, file).toBeGreaterThan(0);
      for (const call of calls) expect(call, file).toContain("testaComPrazo");
    }
  });
});
