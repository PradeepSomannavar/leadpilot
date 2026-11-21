import { execFileSync } from "node:child_process";
import { readFileSync } from "node:fs";
import { join } from "node:path";

import { describe, expect, it } from "vitest";

/** A view que só o módulo da ocupação pode ler. */
const VIEW = "calendar_selected_external_events";

/** O ÚNICO arquivo do alcance autorizado a nomear a view. */
const DONO = "lib/agenda/ocupacao-externa.ts";

/** Os consumidores que precisam continuar chamando a leitura única. */
const CONSUMIDORES = ["app/app/agenda/page.tsx", "app/api/v1/agenda/agendamentos/route.ts"];

const raiz = process.cwd();

function arquivosDoAlcance(): string[] {
  const saida = execFileSync(
    "git",
    ["ls-files", "--", "app/*.ts", "app/*.tsx", "lib/agenda/*.ts", "lib/agenda/*.tsx"],
    { cwd: raiz, encoding: "utf8", maxBuffer: 16 * 1024 * 1024 },
  );
  return saida.split("\n").filter(Boolean);
}

describe("a ocupação do Google tem UMA leitura, e ela é lib/agenda/ocupacao-externa.ts", () => {
  it("nenhum arquivo de app/ ou lib/agenda/ além do dono nomeia a view", () => {
    const alcance = arquivosDoAlcance();
    // Controle de instrumento: uma lista vazia deixaria o `for` abaixo passar
    // sem medir nada, e o verde leria como "ninguém nomeia a view".
    expect(alcance.length, "git ls-files não devolveu arquivo nenhum do alcance").toBeGreaterThan(
      50,
    );
    expect(alcance, "o próprio dono precisa estar no alcance varrido").toContain(DONO);

    const infratores = alcance.filter(
      (arquivo) => arquivo !== DONO && readFileSync(join(raiz, arquivo), "utf8").includes(VIEW),
    );
    expect(
      infratores,
      `só ${DONO} pode ler "${VIEW}" — uma segunda consulta é a divergência da #525 de volta`,
    ).toEqual([]);
  });

  it("CONTROLE: o dono realmente nomeia a view — senão o caso acima passa por vacuidade", () => {
    expect(readFileSync(join(raiz, DONO), "utf8")).toContain(VIEW);
  });

  it("a tela e a rota continuam PEDINDO a leitura única", () => {
    for (const arquivo of CONSUMIDORES) {
      expect(readFileSync(join(raiz, arquivo), "utf8"), arquivo).toContain("lerOcupacaoExterna(");
    }
  });
});
