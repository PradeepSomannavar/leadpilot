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

const ROOT = join(__dirname, "..", "..");
const ROUTE_OPEN = join(ROOT, "app", "api", "v1", "extensions", "[id]", "open", "route.ts");


const PROIBIDAS = [
  "/app/settings",
  "/app/ai/credentials",
  "/app/ai/providers",
  "/app/webhooks",
  "/admin",
];

function originOfRoute(): ts.SourceFile {
  return ts.createSourceFile(
    ROUTE_OPEN,
    readFileSync(ROUTE_OPEN, "utf8"),
    ts.ScriptTarget.Latest,
    true,
  );
}

function valuesOfHref(origin: ts.SourceFile): ts.Expression[] {
  const achados: ts.Expression[] = [];
  const declarations = new Map<string, ts.Expression>();

  const coletarDeclarations = (inValue: ts.Node) => {
    if (ts.isVariableDeclaration(inValue) && ts.isIdentifier(inValue.name) && inValue.initializer) {
      declarations.set(inValue.name.text, inValue.initializer);
    }
    ts.forEachChild(inValue, coletarDeclarations);
  };
  ts.forEachChild(origin, coletarDeclarations);

  const visitar = (inValue: ts.Node) => {
    if (
      ts.isPropertyAssignment(inValue) &&
      ts.isIdentifier(inValue.name) &&
      inValue.name.text === "href" &&
      inValue.initializer
    ) {
      achados.push(inValue.initializer);
    }
    if (ts.isShorthandPropertyAssignment(inValue) && inValue.name.text === "href") {
      const declared = declarations.get("href");


      achados.push(declared ?? inValue.name);
    }
    ts.forEachChild(inValue, visitar);
  };
  ts.forEachChild(origin, visitar);
  return achados;
}

describe("capacity does not come from the package — static guard", () => {
  it("every href returned by the route leaves Capacity destination — never literal", () => {
    const hrefs = valuesOfHref(originOfRoute());
    expect(hrefs.length).toBeGreaterThan(0);

    const inaceitaveis = hrefs.filter((value) => {
      if (ts.isCallExpression(value) && ts.isIdentifier(value.expression)) {
        return value.expression.text !== "destinoDaCapacidade";
      }
      return true;
    });

    expect(
      inaceitaveis.map((v) => v.getText()),
      "href montado, concatenado ou vindo do manifesto abre a porta que o mapa fecha",
    ).toEqual([]);
  });

  it("the route does not concatenate or interpolate to form a destination", () => {
    const text = readFileSync(ROUTE_OPEN, "utf8");

    expect(/`[^`]*\/app[^`]*\$\{/.test(text), "destino montado por template").toBe(false);
    expect(/["']\/app["']\s*\+/.test(text), "destino montado por concatenação").toBe(false);
    expect(
      /startsWith\(\s*["']\/app/.test(text),
      "prefixo em vez de lista fechada: alcança as telas de segredo",
    ).toBe(false);
  });
});

describe("capacity does not come from the package — the map", () => {
  it("no port leads to configuration, credential or administration screen", () => {
    const perigosas = DESTINOS_PERMITIDOS.filter((destination) =>
      PROIBIDAS.some((forbidden) => destination === forbidden || destination.startsWith(`${forbidden}/`)),
    );
    expect(perigosas, "extensão orienta trabalho; não leva a quem guarda segredo").toEqual([]);
  });

  it("every port exists in the navigation catalog — none leads to 404", () => {
    const known = new Set<string>(NAV_CATALOG.map((entry) => entry.href));
    const mortas = DESTINOS_PERMITIDOS.filter((destination) => !known.has(destination));
    expect(mortas, "porta de extensão apontando para tela inexistente").toEqual([]);
  });

  it("every declared capability has a door, and none are left on the map", () => {
    expect(Object.keys(PORTA_DA_CAPACIDADE).sort()).toEqual([...EXTENSION_CAPABILITIES].sort());
  });
});

describe("capability does not come from the package — resolver behavior", () => {
  it("solves every capacity in the list", () => {
    for (const capacity of EXTENSION_CAPABILITIES) {
      expect(destinoDaCapacidade(capacity)).toBe(PORTA_DA_CAPACIDADE[capacity].destino);
    }
  });

  const refusals: ReadonlyArray<readonly [unknown, string]> = [
    ["/app/settings/api-tokens", "endereço cru"],
    ["settings.open", "capacidade inventada"],
    ["tasks.open ", "espaço à direita"],
    ["TASKS.OPEN", "caixa trocada"],
    ["", "vazio"],
    [null, "nulo"],
    [{ toString: (): string => "tasks.open" }, "objeto que finge ser a capacidade"],
  ];
  it.each(refusals)("refusal (%s) without reservation destination — %s", (entry) => {
    expect(destinoDaCapacidade(entry)).toBeNull();
  });
});
