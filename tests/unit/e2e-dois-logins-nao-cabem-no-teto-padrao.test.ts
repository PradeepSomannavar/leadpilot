import { readFileSync, readdirSync } from "node:fs";
import { join } from "node:path";

import { describe, expect, it } from "vitest";

const DIR_AND_2_AND = "tests/e2e";


const CALL_OF_LOGIN = /\blogin(?:ComoAdmin|ComoDono|ComoPapel)\s*\(/g;


const CEILING_DECLARED = /test\.describe\.configure\(\s*\{[^}]*\btimeout\s*:\s*([\d_]+)|test\.setTimeout\(\s*([\d_]+)/g;

function number(raw: string): number {
  return Number(raw.replace(/_/g, ""));
}

function readUnique(file: string, pattern: RegExp, that: string): number {
  const find = pattern.exec(readFileSync(file, "utf8"))?.[1];


  if (!find) throw new Error(`não achei ${that} em ${file} — a sonda deste gate cegou`);
  return number(find);
}

describe("e2e spec that logs in twice declares its own ceiling", () => {
  const patternPlaywright = readUnique(
    "playwright.config.ts",
    /^\s*timeout:\s*([\d_]+),/m,
    "o `timeout` default",
  );
  const windowTotp = readUnique(
    join(DIR_AND_2_AND, "utils/totp.ts"),
    /const period = ([\d_]+)/,
    "o período da janela TOTP",
  );
  const floor = patternPlaywright + windowTotp;

  const specs = readdirSync(DIR_AND_2_AND)
    .filter((name) => name.endsWith(".spec.ts"))
    .map((name) => ({ nome: name, fonte: readFileSync(join(DIR_AND_2_AND, name), "utf8") }))
    .filter(({ fonte: source }) => (source.match(CALL_OF_LOGIN) ?? []).length >= 2);

  it("the scan sees specs (otherwise it is not measuring anything)", () => {
    expect(specs.length, `nenhuma spec com 2+ logins em ${DIR_AND_2_AND} — regex furada?`).toBeGreaterThan(0);
  });

  it.each(specs.map(({ nome: name }) => name))("%s declares a ceiling that fits the second login", (name) => {
    const source = specs.find((s) => s.nome === name)!.fonte;
    const ceilings = [...source.matchAll(CEILING_DECLARED)].map((m) => number(m[1] ?? m[2] ?? ""));

    expect(
      ceilings.length ? Math.min(...ceilings) : 0,
      `${name} loga 2+ vezes: o segundo login espera até uma janela TOTP inteira (${windowTotp} ms) ` +
        `para não repetir código, e o teto padrão é ${patternPlaywright} ms. Declare ` +
        `\`test.describe.configure({ timeout: ${floor} })\` ou mais — senão a spec morre de ` +
        `\`Test timeout\` com o produto funcionando, e o log culpa a tela.`,
    ).toBeGreaterThanOrEqual(floor);
  });
});
