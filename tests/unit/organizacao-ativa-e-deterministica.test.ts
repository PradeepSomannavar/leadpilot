import fs from "node:fs";
import path from "node:path";
import { describe, expect, it } from "vitest";

const RAIZ = process.cwd();
const FONTE = fs.readFileSync(path.join(RAIZ, "lib/auth/server.ts"), "utf8");

/** A cadeia da consulta de memberships, do `.from` até o fim da instrução. */
function consultaDeMemberships(): string {
  const i = FONTE.indexOf('.from("user_organizations")');
  expect(i, "a consulta de memberships sumiu de lib/auth/server.ts").toBeGreaterThan(-1);
  const fim = FONTE.indexOf(";", i);
  return FONTE.slice(i, fim === -1 ? FONTE.length : fim);
}

describe("a organização ativa é escolhida por uma regra, não pelo acaso", () => {
  it("a consulta que alimenta `organizations[0]` pede ORDEM explícita", () => {
    const cadeia = consultaDeMemberships();
    expect(
      /\.order\(/.test(cadeia),
      "a consulta de `user_organizations` não ordena. `resolveActiveOrg` pega " +
        "`organizations[0]` quando não há cookie, então sem `ORDER BY` a organização " +
        "ativa de quem tem duas empresas é o que o Postgres devolver — instável por " +
        "especificação, e sem sinal nenhum na tela.",
    ).toBe(true);
  });

  it("a ordem tem DESEMPATE — senão ela só empurra o acaso um nível", () => {
    const cadeia = consultaDeMemberships();
    const quantas = [...cadeia.matchAll(/\.order\(/g)].length;
    expect(
      quantas,
      `a consulta ordena por ${quantas} critério(s). Com um só, duas linhas de mesmo ` +
        "valor voltam a sair em ordem indeterminada — o desempate precisa ser por " +
        "algo único, como o id da organização.",
    ).toBeGreaterThanOrEqual(2);
  });

  it("`resolveActiveOrg` continua consumindo o PRIMEIRO — o vínculo que dá sentido ao resto", () => {
    expect(
      /organizations\[0\]/.test(FONTE),
      "`resolveActiveOrg` não usa mais `organizations[0]` — reveja se esta ordenação " +
        "ainda decide a organização ativa, ou remova esta guarda com o motivo escrito",
    ).toBe(true);
  });
});
