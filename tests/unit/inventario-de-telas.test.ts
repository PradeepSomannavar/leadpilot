import { readFileSync, readdirSync } from "node:fs";
import path from "node:path";

import { describe, expect, it } from "vitest";

import {
  conferirVacuidade,
  lerInventario,
  reconciliar,
  rotasNoDisco,
} from "../../scripts/inventario-de-telas.leitura";

const ROOT = process.cwd();
const DOC = path.join(ROOT, "docs", "design-system", "screen-flow", "03-screen-inventory.md");

const inventory = lerInventario(readFileSync(DOC, "utf8"));
const routes = rotasNoDisco(path.join(ROOT, "app"), (dir) =>
  readdirSync(dir, { withFileTypes: true }).map((e) => ({
    nome: e.name,
    diretorio: e.isDirectory(),
  })),
).sort();
const reconciliation = reconciliar(inventory, routes);

const COMMAND = "pnpm exec tsx scripts/inventario-de-telas.ts";

function sectionsInFileBruto(text: string): number {
  return (text.match(/^## [A-Z]\./gm) ?? []).length;
}

describe("screen inventory", () => {
  it("case 1 — the instrument measured something", () => {


    conferirVacuidade(inventory, routes);
    expect(inventory.linhas.length).toBeGreaterThanOrEqual(80);
    expect(routes.length).toBeGreaterThanOrEqual(20);
  });

  it("case 2 — the header of each section counts the lines that the section has", () => {
    const divergentes = inventory.secoes
      .filter((s) => s.declarado !== s.contadas)
      .map((s) => `${s.letra}: cabeçalho diz ${s.declarado}, a tabela tem ${s.contadas}`);
    expect(
      divergentes,
      `Cabeçalho de seção divergindo da própria tabela.\nRode \`${COMMAND}\` para o mapa completo.`,
    ).toEqual([]);
  });

  it("case 3 — global totals are those in the tables, not estimates", () => {
    const rows = inventory.linhas;
    const byPrio = (p: string) => rows.filter((l) => l.prio === p).length;
    const measured = {
      intro: rows.length,
      total: rows.length,
      p0: byPrio("P0"),
      p1: byPrio("P1"),
      p2: byPrio("P2"),
      entregues: byPrio("**entregue**"),
      realtime: rows.filter((l) => l.realtime).length,
      crossTenant: rows.filter((l) => l.secao === "M").length,
    };
    expect(
      inventory.totais,
      `A abertura e o Resumo afirmam números que as tabelas não sustentam.\n` +
        `Rode \`${COMMAND}\` e escreva o que ele contou.`,
    ).toEqual(measured);



    expect(
      measured.p0 + measured.p1 + measured.p2 + measured.entregues,
      "Há linha com `Prio` fora de P0/P1/P2/**entregue** — ela não entra em contagem nenhuma.",
    ).toBe(measured.total);
  });

  it("case 5 — the unbuilt list only shrinks", () => {
    expect(
      reconciliation.curadas,
      `Estas rotas estão listadas como "planejado e ainda não construído" e JÁ existem\n` +
        `no disco. Apague-as da lista em docs/design-system/screen-flow/03-screen-inventory.md\n` +
        `(marcador \`inventario:nao-construido\`) — a catraca não afrouxa.`,
    ).toEqual([]);
  });

  it("case 5b — every line without a route on disk is declared in one of the two lists", () => {
    expect(
      reconciliation.naoDeclarados.map((l) => `#${l.numero} ${l.rota}`),
      `Linha do inventário apontando para rota que não existe, sem declaração.\n` +
        `Se é plano que falta construir, entre no bloco \`inventario:nao-construido\`;\n` +
        `se existe por outro mecanismo (Server Action, not-found.tsx), no bloco\n` +
        `\`inventario:outro-mecanismo\` com o arquivo que a implementa.`,
    ).toEqual([]);
  });

  it("case 5c — lists do not name routes that the inventory does not have", () => {
    expect(
      reconciliation.inventadas,
      `Rota declarada nos blocos de reconciliação sem linha numerada correspondente.\n` +
        `Lista que nomeia o que a tabela não tem é lista que ninguém conferiu.`,
    ).toEqual([]);
  });
});
