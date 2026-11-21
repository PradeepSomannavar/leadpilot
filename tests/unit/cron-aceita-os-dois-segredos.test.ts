import { readFileSync, readdirSync } from "node:fs";
import { join } from "node:path";
import { describe, expect, it } from "vitest";

const DIR_CRON = join(__dirname, "..", "..", "app", "api", "v1", "cron");

/** `INTERNAL_CRON_SECRET || INTERNAL_SECRET` e parentes: aceita só o primeiro. */
const SO_O_PRIMEIRO = /INTERNAL_CRON_SECRET\s*(\|\||\?\?)\s*env\.INTERNAL_SECRET/;

function rotasDeCron(): { nome: string; fonte: string }[] {
  return readdirSync(DIR_CRON, { withFileTypes: true })
    .filter((e) => e.isDirectory())
    .map((e) => ({ nome: e.name, fonte: readFileSync(join(DIR_CRON, e.name, "route.ts"), "utf8") }))
    .sort((a, b) => a.nome.localeCompare(b.nome));
}

describe("autenticação das rotas de cron", () => {
  it("nenhuma rota aceita só o primeiro dos dois segredos", () => {
    const culpadas = rotasDeCron()
      .filter((r) => SO_O_PRIMEIRO.test(r.fonte))
      .map((r) => r.nome);

    expect(
      culpadas,
      "Rota(s) que só aceitam o primeiro segredo definido: " +
        `${culpadas.join(", ")}. O scheduler manda Bearer $INTERNAL_SECRET e elas ` +
        "responderiam 401 em silêncio. Use autorizaCron() de lib/auth/cron-auth.ts.",
    ).toEqual([]);
  });

  it("toda rota confere o Bearer contra os DOIS segredos", () => {
    const DOIS_NO_CODIGO = /env\.INTERNAL_CRON_SECRET[\s\S]{0,300}env\.INTERNAL_SECRET/;
    const semOsDois = rotasDeCron()
      .filter((r) => !r.fonte.includes("autorizaCron(") && !DOIS_NO_CODIGO.test(r.fonte))
      .map((r) => r.nome);

    expect(
      semOsDois,
      `Rota(s) de cron sem os dois segredos no caminho de auth: ${semOsDois.join(", ")}.`,
    ).toEqual([]);
  });

  it("toda rota autoriza pelo portão compartilhado — autorizaCron(), em tempo constante", () => {
    const semHelper = rotasDeCron()
      .filter((r) => !r.fonte.includes("autorizaCron("))
      .map((r) => r.nome);

    expect(
      semHelper,
      `Rota(s) de cron sem autorizaCron() de lib/auth/cron-auth.ts: ${semHelper.join(", ")}.`,
    ).toEqual([]);
  });

  it("o inventário não está vazio — senão os dois casos acima passam por vacuidade", () => {
    expect(rotasDeCron().length).toBeGreaterThan(20);
  });
});
