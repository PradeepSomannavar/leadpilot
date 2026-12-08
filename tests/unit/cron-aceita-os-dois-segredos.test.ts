import { readFileSync, readdirSync } from "node:fs";
import { join } from "node:path";
import { describe, expect, it } from "vitest";

const DIR_CRON = join(__dirname, "..", "..", "app", "api", "v1", "cron");


const ONLY_FIRST = /INTERNAL_CRON_SECRET\s*(\|\||\?\?)\s*env\.INTERNAL_SECRET/;

function routesOfCron(): { nome: string; fonte: string }[] {
  return readdirSync(DIR_CRON, { withFileTypes: true })
    .filter((e) => e.isDirectory())
    .map((e) => ({ nome: e.name, fonte: readFileSync(join(DIR_CRON, e.name, "route.ts"), "utf8") }))
    .sort((a, b) => a.nome.localeCompare(b.nome));
}

describe("cron route authentication", () => {
  it("no route accepts only the first of the two secrets", () => {
    const culpadas = routesOfCron()
      .filter((r) => ONLY_FIRST.test(r.fonte))
      .map((r) => r.nome);

    expect(
      culpadas,
      "Rota(s) que só aceitam o primeiro segredo definido: " +
        `${culpadas.join(", ")}. O scheduler manda Bearer $INTERNAL_SECRET e elas ` +
        "responderiam 401 em silêncio. Use autorizaCron() de lib/auth/cron-auth.ts.",
    ).toEqual([]);
  });

  it("every route checks the Bearer against the TWO secrets", () => {
    const TWO_IN_CODE = /env\.INTERNAL_CRON_SECRET[\s\S]{0,300}env\.INTERNAL_SECRET/;
    const withoutTwo = routesOfCron()
      .filter((r) => !r.fonte.includes("authorizeCron(") && !TWO_IN_CODE.test(r.fonte))
      .map((r) => r.nome);

    expect(
      withoutTwo,
      `Rota(s) de cron sem os dois segredos no caminho de auth: ${withoutTwo.join(", ")}.`,
    ).toEqual([]);
  });

  it("every route authorizes through the shared gate — authorizeCron(), in constant time", () => {
    const withoutHelper = routesOfCron()
      .filter((r) => !r.fonte.includes("authorizeCron("))
      .map((r) => r.nome);

    expect(
      withoutHelper,
      `Rota(s) de cron sem autorizaCron() de lib/auth/cron-auth.ts: ${withoutHelper.join(", ")}.`,
    ).toEqual([]);
  });

  it("the inventory is not empty — otherwise the two cases above are considered empty", () => {
    expect(routesOfCron().length).toBeGreaterThan(20);
  });
});
