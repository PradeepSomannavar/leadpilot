import { readFileSync, readdirSync } from "node:fs";
import { join } from "node:path";

import { describe, expect, it } from "vitest";

const DIR_E2E = "tests/e2e";

/** `loginComoAdmin(`, `loginComoDono(`, `loginComoPapel(` — a chamada, não o import. */
const CHAMADA_DE_LOGIN = /\blogin(?:ComoAdmin|ComoDono|ComoPapel)\s*\(/g;

/** `test.describe.configure({ timeout: N })` e `test.setTimeout(N)`. */
const TETO_DECLARADO = /test\.describe\.configure\(\s*\{[^}]*\btimeout\s*:\s*([\d_]+)|test\.setTimeout\(\s*([\d_]+)/g;

function numero(cru: string): number {
  return Number(cru.replace(/_/g, ""));
}

function lerUnico(arquivo: string, padrao: RegExp, oQue: string): number {
  const achado = padrao.exec(readFileSync(arquivo, "utf8"))?.[1];
  // Sonda que não acha devolve `undefined` e faria toda a varredura passar em
  // silêncio: o instrumento quebrado lê igual a "está tudo certo".
  if (!achado) throw new Error(`não achei ${oQue} em ${arquivo} — a sonda deste gate cegou`);
  return numero(achado);
}

describe("spec de e2e que loga duas vezes declara o próprio teto", () => {
  const padraoDoPlaywright = lerUnico(
    "playwright.config.ts",
    /^\s*timeout:\s*([\d_]+),/m,
    "o `timeout` default",
  );
  const janelaTotp = lerUnico(
    join(DIR_E2E, "utils/totp.ts"),
    /const period = ([\d_]+)/,
    "o período da janela TOTP",
  );
  const piso = padraoDoPlaywright + janelaTotp;

  const specs = readdirSync(DIR_E2E)
    .filter((nome) => nome.endsWith(".spec.ts"))
    .map((nome) => ({ nome, fonte: readFileSync(join(DIR_E2E, nome), "utf8") }))
    .filter(({ fonte }) => (fonte.match(CHAMADA_DE_LOGIN) ?? []).length >= 2);

  it("a varredura enxerga specs (senão ela não está medindo nada)", () => {
    expect(specs.length, `nenhuma spec com 2+ logins em ${DIR_E2E} — regex furada?`).toBeGreaterThan(0);
  });

  it.each(specs.map(({ nome }) => nome))("%s declara um teto que cabe o segundo login", (nome) => {
    const fonte = specs.find((s) => s.nome === nome)!.fonte;
    const tetos = [...fonte.matchAll(TETO_DECLARADO)].map((m) => numero(m[1] ?? m[2] ?? ""));

    expect(
      tetos.length ? Math.min(...tetos) : 0,
      `${nome} loga 2+ vezes: o segundo login espera até uma janela TOTP inteira (${janelaTotp} ms) ` +
        `para não repetir código, e o teto padrão é ${padraoDoPlaywright} ms. Declare ` +
        `\`test.describe.configure({ timeout: ${piso} })\` ou mais — senão a spec morre de ` +
        `\`Test timeout\` com o produto funcionando, e o log culpa a tela.`,
    ).toBeGreaterThanOrEqual(piso);
  });
});
