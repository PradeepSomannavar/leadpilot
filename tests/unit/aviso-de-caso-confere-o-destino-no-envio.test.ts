import { readFileSync, readdirSync } from "node:fs";
import { join } from "node:path";

import { describe, expect, it } from "vitest";

import {
  ERROS_DA_ENTREGA_DE_AVISO,
  FRASE_DO_ERRO_DO_AVISO,
} from "@/lib/escalacao/vocabulario-do-aviso";

const RAIZ = join(process.cwd(), "supabase");
const MIGRATIONS = join(RAIZ, "migrations");
const BASELINE = readFileSync(join(RAIZ, "baseline.sql"), "utf8");

/** O código que a recusa no envio grava. */
const CODIGO = "destino_da_propria_organizacao";

/** O nome da constraint — é ele que torna a medida ancorada, e não por substring. */
const CONSTRAINT = "entregas_de_aviso_de_caso_erro_codigo_check";

function literaisDoCheck(texto: string): string[] {
  const i = texto.lastIndexOf(CONSTRAINT);
  expect(i, `a constraint ${CONSTRAINT} sumiu do artefato`).toBeGreaterThan(-1);
  // Do nome da constraint até o primeiro `check (` que vem depois dele.
  const abre = texto.indexOf("check (", i);
  expect(abre, "nenhum `check (` depois do nome da constraint").toBeGreaterThan(-1);
  const fecha = texto.indexOf("));", abre);
  expect(fecha, "o `check (` não fecha").toBeGreaterThan(-1);
  const corpo = texto.slice(abre, fecha);
  // Os literais entre apóstrofos, na ordem em que estão no arquivo.
  return [...corpo.matchAll(/'([^']+)'/g)].map((m) => m[1]!);
}

/** As migrations que nomeiam a constraint, em ordem de aplicação. */
const naCadeia = readdirSync(MIGRATIONS)
  .filter((f) => f.endsWith(".sql"))
  .sort()
  .map((arquivo) => ({ arquivo, texto: readFileSync(join(MIGRATIONS, arquivo), "utf8") }))
  .filter((x) => x.texto.includes(CONSTRAINT));

describe("o código da recusa no envio, no vocabulário fechado", () => {
  it("a sonda está viva — a constraint existe na cadeia e no baseline", () => {
    expect(naCadeia.length, "nenhuma migration nomeia a constraint").toBeGreaterThan(0);
    expect(BASELINE, "a constraint sumiu do baseline").toContain(CONSTRAINT);
  });

  it("está na tupla do TypeScript", () => {
    expect(ERROS_DA_ENTREGA_DE_AVISO).toContain(CODIGO);
  });


  it("os DOIS artefatos de schema aceitam o código — e dizem a MESMA coisa", () => {
    const daCadeia = literaisDoCheck(naCadeia.at(-1)!.texto);
    const doBaseline = literaisDoCheck(BASELINE);

    expect(
      daCadeia,
      "a migration nova não acrescentou o código ao CHECK: o UPDATE do motor estouraria 23514",
    ).toContain(CODIGO);
    expect(
      doBaseline,
      "o baseline ficou para trás: quem instala numa VPS não receberia o código novo",
    ).toContain(CODIGO);

    expect(doBaseline, "cadeia e baseline listam o vocabulário em ordens diferentes").toEqual(
      daCadeia,
    );
  });

  it("o vocabulário do TIPO é exatamente o do CHECK — nenhum sobre, nenhum falta", () => {
    const daCadeia = literaisDoCheck(naCadeia.at(-1)!.texto);
    expect([...ERROS_DA_ENTREGA_DE_AVISO].sort()).toEqual([...daCadeia].sort());
  });
});

describe("a recusa não é silêncio — o registro do desfecho", () => {
  it("o motor condena a entrega com este código, e não com um genérico", () => {
    const motor = readFileSync(
      join(process.cwd(), "lib", "escalacao", "aviso-ao-suporte.ts"),
      "utf8",
    );
    const i = motor.indexOf("destinoEhDaPropriaOrganizacao(orgId, ");
    expect(
      i,
      "o motor deixou de conferir o destino antes de enviar — o laço volta a ser possível",
    ).toBeGreaterThan(-1);
    // A janela é generosa de propósito: ela existe para exigir que a checagem e a
    // recusa estejam no MESMO ramo, não para medir quantas linhas cabem entre elas.
    const ramo = motor.slice(i, i + 700);
    expect(ramo, "a recusa da guarda não usa o código próprio").toContain(
      `"${CODIGO}"`,
    );
    expect(ramo, "a recusa chama \`condena\` — sem isso não há linha, nem Central").toContain(
      "condena(",
    );
  });
});
