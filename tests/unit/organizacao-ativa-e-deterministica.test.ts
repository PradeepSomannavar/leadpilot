import fs from "node:fs";
import path from "node:path";
import { describe, expect, it } from "vitest";

const ROOT = process.cwd();
const SOURCE = fs.readFileSync(path.join(ROOT, "lib/auth/server.ts"), "utf8");


function queryOfMemberships(): string {
  const i = SOURCE.indexOf('.from("user_organizations")');
  expect(i, "a consulta de memberships sumiu de lib/auth/server.ts").toBeGreaterThan(-1);
  const end = SOURCE.indexOf(";", i);
  return SOURCE.slice(i, end === -1 ? SOURCE.length : end);
}

describe("the active organization is chosen by a rule, not by chance", () => {
  it("the query that feeds `organizations[0]` asks for explicit ORDER", () => {
    const chain = queryOfMemberships();
    expect(
      /\.order\(/.test(chain),
      "a consulta de `user_organizations` não ordena. `resolveActiveOrg` pega " +
        "`organizations[0]` quando não há cookie, então sem `ORDER BY` a organização " +
        "ativa de quem tem duas empresas é o que o Postgres devolver — instável por " +
        "especificação, e sem sinal nenhum na tela.",
    ).toBe(true);
  });

  it("order has a TIE BREAKER — otherwise it just pushes chance one level", () => {
    const chain = queryOfMemberships();
    const howmany = [...chain.matchAll(/\.order\(/g)].length;
    expect(
      howmany,
      `a consulta ordena por ${howmany} critério(s). Com um só, duas linhas de mesmo ` +
        "valor voltam a sair em ordem indeterminada — o desempate precisa ser por " +
        "algo único, como o id da organização.",
    ).toBeGreaterThanOrEqual(2);
  });

  it("`resolveActiveOrg` continues to consume the FIRST — the bond that gives meaning to the rest", () => {
    expect(
      /organizations\[0\]/.test(SOURCE),
      "`resolveActiveOrg` não usa mais `organizations[0]` — reveja se esta ordenação " +
        "ainda decide a organização ativa, ou remova esta guarda com o motivo escrito",
    ).toBe(true);
  });
});
