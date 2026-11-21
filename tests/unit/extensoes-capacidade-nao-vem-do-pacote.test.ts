import { readFileSync } from "node:fs";
import { join } from "node:path";

import ts from "typescript";
import { describe, expect, it } from "vitest";

import {
  DESTINOS_PERMITIDOS,
  EXTENSION_CAPABILITIES,
  PORTA_DA_CAPACIDADE,
  destinoDaCapacidade,
} from "@/lib/extensions/capacidades";
import { NAV_CATALOG } from "@/lib/navigation/catalogo";

const RAIZ = join(__dirname, "..", "..");
const ROTA_OPEN = join(RAIZ, "app", "api", "v1", "extensions", "[id]", "open", "route.ts");

/** Telas que uma extensão nunca pode abrir: é onde a instalação guarda segredo. */
const PROIBIDAS = [
  "/app/settings",
  "/app/ai/credentials",
  "/app/ai/providers",
  "/app/webhooks",
  "/admin",
];

function origemDaRota(): ts.SourceFile {
  return ts.createSourceFile(
    ROTA_OPEN,
    readFileSync(ROTA_OPEN, "utf8"),
    ts.ScriptTarget.Latest,
    true,
  );
}

function valoresDeHref(origem: ts.SourceFile): ts.Expression[] {
  const achados: ts.Expression[] = [];
  const declaracoes = new Map<string, ts.Expression>();

  const coletarDeclaracoes = (no: ts.Node) => {
    if (ts.isVariableDeclaration(no) && ts.isIdentifier(no.name) && no.initializer) {
      declaracoes.set(no.name.text, no.initializer);
    }
    ts.forEachChild(no, coletarDeclaracoes);
  };
  ts.forEachChild(origem, coletarDeclaracoes);

  const visitar = (no: ts.Node) => {
    if (
      ts.isPropertyAssignment(no) &&
      ts.isIdentifier(no.name) &&
      no.name.text === "href" &&
      no.initializer
    ) {
      achados.push(no.initializer);
    }
    if (ts.isShorthandPropertyAssignment(no) && no.name.text === "href") {
      const declarado = declaracoes.get("href");
      // Abreviação sem declaração visível no arquivo: não dá para afirmar a origem, então
      // conta como inaceitável em vez de sumir da medição.
      achados.push(declarado ?? no.name);
    }
    ts.forEachChild(no, visitar);
  };
  ts.forEachChild(origem, visitar);
  return achados;
}

describe("a capacidade não vem do pacote — guarda estática", () => {
  it("todo href devolvido pela rota sai de destinoDaCapacidade — nunca de literal", () => {
    const hrefs = valoresDeHref(origemDaRota());
    expect(hrefs.length).toBeGreaterThan(0);

    const inaceitaveis = hrefs.filter((valor) => {
      if (ts.isCallExpression(valor) && ts.isIdentifier(valor.expression)) {
        return valor.expression.text !== "destinoDaCapacidade";
      }
      return true;
    });

    expect(
      inaceitaveis.map((v) => v.getText()),
      "href montado, concatenado ou vindo do manifesto abre a porta que o mapa fecha",
    ).toEqual([]);
  });

  it("a rota não concatena nem interpola para formar um destino", () => {
    const texto = readFileSync(ROTA_OPEN, "utf8");
    // Template string contendo `/app` é a forma clássica de montar destino a partir de dado.
    expect(/`[^`]*\/app[^`]*\$\{/.test(texto), "destino montado por template").toBe(false);
    expect(/["']\/app["']\s*\+/.test(texto), "destino montado por concatenação").toBe(false);
    expect(
      /startsWith\(\s*["']\/app/.test(texto),
      "prefixo em vez de lista fechada: alcança as telas de segredo",
    ).toBe(false);
  });
});

describe("a capacidade não vem do pacote — o mapa", () => {
  it("nenhuma porta leva a tela de configuração, credencial ou administração", () => {
    const perigosas = DESTINOS_PERMITIDOS.filter((destino) =>
      PROIBIDAS.some((proibida) => destino === proibida || destino.startsWith(`${proibida}/`)),
    );
    expect(perigosas, "extensão orienta trabalho; não leva a quem guarda segredo").toEqual([]);
  });

  it("toda porta existe no catálogo de navegação — nenhuma leva a 404", () => {
    const conhecidos = new Set<string>(NAV_CATALOG.map((entrada) => entrada.href));
    const mortas = DESTINOS_PERMITIDOS.filter((destino) => !conhecidos.has(destino));
    expect(mortas, "porta de extensão apontando para tela inexistente").toEqual([]);
  });

  it("toda capacidade declarada tem porta, e nenhuma sobra no mapa", () => {
    expect(Object.keys(PORTA_DA_CAPACIDADE).sort()).toEqual([...EXTENSION_CAPABILITIES].sort());
  });
});

describe("a capacidade não vem do pacote — comportamento do resolvedor", () => {
  it("resolve toda capacidade da lista", () => {
    for (const capacidade of EXTENSION_CAPABILITIES) {
      expect(destinoDaCapacidade(capacidade)).toBe(PORTA_DA_CAPACIDADE[capacidade].destino);
    }
  });

  const recusas: ReadonlyArray<readonly [unknown, string]> = [
    ["/app/settings/api-tokens", "endereço cru"],
    ["settings.open", "capacidade inventada"],
    ["tasks.open ", "espaço à direita"],
    ["TASKS.OPEN", "caixa trocada"],
    ["", "vazio"],
    [null, "nulo"],
    [{ toString: (): string => "tasks.open" }, "objeto que finge ser a capacidade"],
  ];
  it.each(recusas)("recusa (%s) sem destino de reserva — %s", (entrada) => {
    expect(destinoDaCapacidade(entrada)).toBeNull();
  });
});
