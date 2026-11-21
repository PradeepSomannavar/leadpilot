import { readFileSync, readdirSync } from "node:fs";
import path from "node:path";

import { describe, expect, it } from "vitest";

import {
  conferirVacuidade,
  lerInventario,
  reconciliar,
  rotasNoDisco,
} from "../../scripts/inventario-de-telas.leitura";

const RAIZ = process.cwd();
const DOC = path.join(RAIZ, "docs", "design-system", "screen-flow", "03-screen-inventory.md");

const inventario = lerInventario(readFileSync(DOC, "utf8"));
const rotas = rotasNoDisco(path.join(RAIZ, "app"), (dir) =>
  readdirSync(dir, { withFileTypes: true }).map((e) => ({
    nome: e.name,
    diretorio: e.isDirectory(),
  })),
).sort();
const reconciliacao = reconciliar(inventario, rotas);

const COMANDO = "pnpm exec tsx scripts/inventario-de-telas.ts";

function secoesNoArquivoBruto(texto: string): number {
  return (texto.match(/^## [A-Z]\./gm) ?? []).length;
}

describe("inventário de telas", () => {
  it("caso 1 — o instrumento mediu alguma coisa", () => {
    // `conferirVacuidade` lança. Envolver em `expect(...).not.toThrow()` deixaria
    // a mensagem dele (que diz QUAL conjunto veio vazio) fora da saída do vitest.
    conferirVacuidade(inventario, rotas);
    expect(inventario.linhas.length).toBeGreaterThanOrEqual(80);
    expect(rotas.length).toBeGreaterThanOrEqual(20);
  });

  it("caso 2 — o cabeçalho de cada seção conta as linhas que a seção tem", () => {
    const divergentes = inventario.secoes
      .filter((s) => s.declarado !== s.contadas)
      .map((s) => `${s.letra}: cabeçalho diz ${s.declarado}, a tabela tem ${s.contadas}`);
    expect(
      divergentes,
      `Cabeçalho de seção divergindo da própria tabela.\nRode \`${COMANDO}\` para o mapa completo.`,
    ).toEqual([]);
  });

  it("caso 3 — os totais globais são os das tabelas, não estimativas", () => {
    const linhas = inventario.linhas;
    const porPrio = (p: string) => linhas.filter((l) => l.prio === p).length;
    const medido = {
      intro: linhas.length,
      total: linhas.length,
      p0: porPrio("P0"),
      p1: porPrio("P1"),
      p2: porPrio("P2"),
      entregues: porPrio("**entregue**"),
      realtime: linhas.filter((l) => l.realtime).length,
      crossTenant: linhas.filter((l) => l.secao === "M").length,
    };
    expect(
      inventario.totais,
      `A abertura e o Resumo afirmam números que as tabelas não sustentam.\n` +
        `Rode \`${COMANDO}\` e escreva o que ele contou.`,
    ).toEqual(medido);

    // A soma tem de fechar: uma linha sem `Prio` reconhecido sumiria das quatro
    // contagens acima e nenhuma delas acusaria — o total continuaria certo.
    expect(
      medido.p0 + medido.p1 + medido.p2 + medido.entregues,
      "Há linha com `Prio` fora de P0/P1/P2/**entregue** — ela não entra em contagem nenhuma.",
    ).toBe(medido.total);
  });

  it("caso 5 — a lista de não-construído só encolhe", () => {
    expect(
      reconciliacao.curadas,
      `Estas rotas estão listadas como "planejado e ainda não construído" e JÁ existem\n` +
        `no disco. Apague-as da lista em docs/design-system/screen-flow/03-screen-inventory.md\n` +
        `(marcador \`inventario:nao-construido\`) — a catraca não afrouxa.`,
    ).toEqual([]);
  });

  it("caso 5b — toda linha sem rota no disco está declarada em uma das duas listas", () => {
    expect(
      reconciliacao.naoDeclarados.map((l) => `#${l.numero} ${l.rota}`),
      `Linha do inventário apontando para rota que não existe, sem declaração.\n` +
        `Se é plano que falta construir, entre no bloco \`inventario:nao-construido\`;\n` +
        `se existe por outro mecanismo (Server Action, not-found.tsx), no bloco\n` +
        `\`inventario:outro-mecanismo\` com o arquivo que a implementa.`,
    ).toEqual([]);
  });

  it("caso 5c — as listas não nomeiam rota que o inventário não tem", () => {
    expect(
      reconciliacao.inventadas,
      `Rota declarada nos blocos de reconciliação sem linha numerada correspondente.\n` +
        `Lista que nomeia o que a tabela não tem é lista que ninguém conferiu.`,
    ).toEqual([]);
  });
});
