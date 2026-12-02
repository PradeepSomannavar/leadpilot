import { readFileSync } from "node:fs";
import { describe, expect, it } from "vitest";

const SOURCE = readFileSync("lib/channels/zernio/envelope.ts", "utf8");


function fieldsWithoutType(): string[] {
  const names: string[] = [];
  for (const row of SOURCE.split("\n")) {
    const m = /^\s*([A-Za-z_]\w*):\s*z\.unknown\(\)/.exec(row);
    if (m) names.push(m[1]!);
  }
  return names.sort();
}

function declaredWithoutType(): string[] | null {
  const m = /Sem tipo \(o leitor aceita qualquer forma\):\s*([^\n]*)/.exec(SOURCE);
  if (!m) return null;
  return [...m[1]!.matchAll(/`([^`]+)`/g)].map((x) => x[1]!).sort();
}

describe("the header rule describes the zernium envelope schema (item 4 of #290)", () => {
  it("the header DECLARES, in the marked line, the same set that the schema leaves untyped", () => {


    expect(declaredWithoutType()).toEqual(fieldsWithoutType());
  });

  it("the header does not repeat the old rule", () => {
    expect(SOURCE).not.toContain("sem guarda própria");
  });
});
