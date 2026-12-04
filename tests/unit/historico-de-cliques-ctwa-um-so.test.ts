import { readFileSync, readdirSync } from "node:fs";
import { join } from "node:path";

import { describe, expect, it } from "vitest";

const ROOT = join(__dirname, "../..");
const ROOT_AND_2_AND = join(ROOT, "tests/e2e");
const ROOT_APP = join(ROOT, "app");
const TESTID = "historico-de-cliques-ctwa";

const COMPONENT_PANEL = "app/app/settings/conversoes/_historicoCliques.tsx";
const WAIT = "esperarARevelacao(";


export type Leitura = {

  linha: number;

  protegida: boolean;
};

export function leiturasDoTestid(source: string, testid = TESTID): Leitura[] {
  const rows = source.split("\n");
  const readings: Leitura[] = [];
  let lastClick = -1;

  rows.forEach((row, index) => {
    if (/\.click\s*\(/.test(row)) lastClick = index;
    const quoteTestid =
      row.includes(`getByTestId("${testid}")`) || row.includes(`getByTestId('${testid}')`);
    if (!quoteTestid) return;

    const window = rows.slice(lastClick + 1, index + 1).join("\n");


    readings.push({ linha: index + 1, protegida: lastClick === -1 || window.includes(WAIT) });
  });

  return readings;
}

function files(directory: string, extension: string): string[] {
  return readdirSync(directory, { recursive: true, encoding: "utf8" })
    .filter((file) => file.endsWith(extension))
    .map((file) => join(directory, file));
}

describe("CTWA click history is one, read after disclosure (#4618)", () => {
  it("the probe sees click without waiting, click with waiting and reading without clicking", () => {
    const withoutWait = [
      'import { expect, test } from "./helpers/test";',
      'await page.getByRole("link", { name: "Histórico de envios" }).click();',
      'const painel = page.getByTestId("historico-de-cliques-ctwa");',
    ].join("\n");
    expect(leiturasDoTestid(withoutWait)).toEqual([{ linha: 3, protegida: false }]);

    const withWait = [
      'await page.getByRole("link", { name: "Histórico de envios" }).click();',
      "await esperarARevelacao(page);",
      'const painel = page.getByTestId("historico-de-cliques-ctwa");',
    ].join("\n");
    expect(leiturasDoTestid(withWait)).toEqual([{ linha: 3, protegida: true }]);



    const withoutClick = 'const painel = page.getByTestId("historico-de-cliques-ctwa");';
    expect(leiturasDoTestid(withoutClick)).toEqual([{ linha: 1, protegida: true }]);


    const waitBeforeDoClick = [
      "await esperarARevelacao(page);",
      'await page.getByRole("link", { name: "Histórico de envios" }).click();',
      'const painel = page.getByTestId("historico-de-cliques-ctwa");',
    ].join("\n");
    expect(leiturasDoTestid(waitBeforeDoClick)).toEqual([{ linha: 3, protegida: false }]);
  });

  it("no spec reads the panel after a click without waiting for the reveal", () => {
    const specs = files(ROOT_AND_2_AND, ".spec.ts");
    expect(specs.length).toBeGreaterThan(0);

    const pending: string[] = [];
    for (const spec of specs) {
      const source = readFileSync(spec, "utf8");
      if (!source.includes(TESTID)) continue;
      for (const reading of leiturasDoTestid(source)) {
        if (reading.protegida) continue;
        pending.push(
          `${spec.slice(ROOT.length + 1)}:${reading.linha} — lê \`${TESTID}\` depois de um clique sem ` +
            `\`${WAIT}page)\`: até o React esvaziar a caixa do streaming o bloco existe 2x e o modo estrito reprova`,
        );
      }
    }

    expect(
      pending,
      "o clique que troca de aba é navegação de cliente, e a fixture só espera `goto`/`reload`/`goBack`/`goForward`: " +
        "espere a revelação antes de ler o testid",
    ).toEqual([]);
  });

  it("the panel has a single component, mounted once on the page", () => {
    const withTestid = files(ROOT_APP, ".tsx").filter((file) =>
      readFileSync(file, "utf8").includes(`data-testid="${TESTID}"`),
    );
    expect(withTestid.map((file) => file.slice(ROOT.length + 1))).toEqual([
      COMPONENT_PANEL,
    ]);

    const page = readFileSync(join(ROOT, "app/app/settings/conversoes/page.tsx"), "utf8");
    expect(page.match(/<HistoricoDeCliques\b/g) ?? []).toHaveLength(1);
  });
});
