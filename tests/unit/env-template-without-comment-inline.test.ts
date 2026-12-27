import { readFileSync } from "node:fs";
import { join } from "node:path";

import { describe, expect, it } from "vitest";

const TEMPLATE = ".env.example";

const ASSIGNMENT = /^([A-Za-z_][A-Za-z0-9_]*)=(.*)$/;

function cited(value: string): boolean {
  const v = value.trim();
  return v.length > 1 && v[0] === v[v.length - 1] && (v[0] === '"' || v[0] === "'");
}

describe("environment template — no inline comments", () => {
  it("no key has a comment on the same line as the value", () => {
    const text = readFileSync(join(process.cwd(), TEMPLATE), "utf8");

    const offenders = text
      .split("\n")
      .map((row, i) => ({ row, number: i + 1 }))
      .filter(({ row }) => {
        const m = ASSIGNMENT.exec(row);
        if (!m) return false;
        const value = m[2] ?? "";
        if (cited(value)) return false;
        return /\s+#/.test(value);
      })
      .map(({ row, number }) => `${TEMPLATE}:${number}  ${row.trim()}`);

    expect(
      offenders,
      `Comment on the same line as the value. Shell parsers include the comment in the value. Move it to the line above:\n${offenders.join("\n")}`,
    ).toEqual([]);
  });
});
