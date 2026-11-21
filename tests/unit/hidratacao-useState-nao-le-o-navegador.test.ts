import { readdirSync, readFileSync } from "node:fs";
import { join, posix } from "node:path";

import ts from "typescript";
import { describe, expect, it } from "vitest";

const RAIZ = join(__dirname, "..", "..");
const DIRS = ["app", "components", "lib", "hooks"];

const GLOBAIS_DO_NAVEGADOR = new Set([
  "window",
  "document",
  "localStorage",
  "sessionStorage",
  "navigator",
  "location",
  "history",
  "screen",
  "matchMedia",
  "Notification",
  "getComputedStyle",
  "requestAnimationFrame",
  "cancelAnimationFrame",
  "IntersectionObserver",
  "ResizeObserver",
  "MutationObserver",
  "indexedDB",
  "caches",
  "customElements",
  "visualViewport",
]);

/** Caminhos relativos à raiz, em POSIX — a identidade do módulo neste arquivo. */
export function arquivosVigiados(): string[] {
  const saida: string[] = [];
  const descer = (dir: string): void => {
    for (const e of readdirSync(join(RAIZ, dir), { withFileTypes: true })) {
      if (e.name === "node_modules" || e.name.startsWith(".")) continue;
      const rel = posix.join(dir, e.name);
      if (e.isDirectory()) descer(rel);
      else if (/\.tsx?$/.test(e.name) && !/\.test\.tsx?$/.test(e.name)) saida.push(rel);
    }
  };
  for (const d of DIRS) descer(d);
  return saida.sort();
}

export function fontesDoRepositorio(): Map<string, string> {
  const mapa = new Map<string, string>();
  for (const rel of arquivosVigiados()) mapa.set(rel, readFileSync(join(RAIZ, rel), "utf8"));
  return mapa;
}

/** `@/lib/x` e `./x` viram o caminho relativo à raiz, ou `null` se for pacote. */
function resolverModulo(especificador: string, deArquivo: string, fontes: Map<string, string>): string | null {
  let base: string;
  if (especificador.startsWith("@/")) base = especificador.slice(2);
  else if (especificador.startsWith(".")) base = posix.join(posix.dirname(deArquivo), especificador);
  else return null;
  for (const sufixo of [".ts", ".tsx", "/index.ts", "/index.tsx"]) {
    if (fontes.has(base + sufixo)) return base + sufixo;
  }
  return null;
}

type Indice = (rel: string) => { funcoes: Map<string, ts.Node>; imports: Map<string, string> } | undefined;

type Busca = {
  funcoes: (arquivo: string) => Map<string, ts.Node> | undefined;
  imports: (arquivo: string) => Map<string, string> | undefined;
};

const cacheDeIndice = new WeakMap<Map<string, string>, Indice>();

function funcoesDoArquivo(sf: ts.SourceFile): Map<string, ts.Node> {
  const mapa = new Map<string, ts.Node>();
  for (const st of sf.statements) {
    if (ts.isFunctionDeclaration(st) && st.name && st.body) {
      mapa.set(st.name.text, st);
    } else if (ts.isVariableStatement(st)) {
      for (const d of st.declarationList.declarations) {
        if (!ts.isIdentifier(d.name) || !d.initializer) continue;
        if (ts.isArrowFunction(d.initializer) || ts.isFunctionExpression(d.initializer)) {
          mapa.set(d.name.text, d.initializer);
        }
      }
    }
  }
  return mapa;
}

function importsDoArquivo(sf: ts.SourceFile, fontes: Map<string, string>): Map<string, string> {
  const mapa = new Map<string, string>();
  for (const st of sf.statements) {
    if (!ts.isImportDeclaration(st) || !st.importClause) continue;
    // `import x = require("y")` também é ImportDeclaration, e ali o
    // `moduleSpecifier` não é literal de string.
    if (!ts.isStringLiteral(st.moduleSpecifier)) continue;
    const alvo = resolverModulo(st.moduleSpecifier.text, sf.fileName, fontes);
    if (!alvo) continue;
    const cl = st.importClause;
    if (cl.name) mapa.set(cl.name.text, alvo);
    if (cl.namedBindings && ts.isNamedImports(cl.namedBindings)) {
      for (const el of cl.namedBindings.elements) mapa.set(el.name.text, alvo);
    }
  }
  return mapa;
}

function indice(fontes: Map<string, string>): Indice {
  const existente = cacheDeIndice.get(fontes);
  if (existente) return existente;
  // Preguiçoso: só o arquivo que a busca alcança é parseado.
  const porArquivo = new Map<string, { funcoes: Map<string, ts.Node>; imports: Map<string, string> }>();
  const novo: Indice = (rel) => {
    const pronto = porArquivo.get(rel);
    if (pronto) return pronto;
    const fonte = fontes.get(rel);
    if (fonte === undefined) return undefined;
    const arquivo = ts.createSourceFile(rel, fonte, ts.ScriptTarget.Latest, true);
    const item = { funcoes: funcoesDoArquivo(arquivo), imports: importsDoArquivo(arquivo, fontes) };
    porArquivo.set(rel, item);
    return item;
  };
  cacheDeIndice.set(fontes, novo);
  return novo;
}

/** O índice do repositório, com o arquivo sob varredura por cima. */
function buscaCom(fontes: Map<string, string>, nomeDoArquivo: string, fonte: string): Busca {
  const idx = indice(fontes);
  const arquivo = ts.createSourceFile(nomeDoArquivo, fonte, ts.ScriptTarget.Latest, true);
  const fns = funcoesDoArquivo(arquivo);
  const imp = importsDoArquivo(arquivo, fontes);
  return {
    funcoes: (rel) => (rel === nomeDoArquivo ? fns : idx(rel)?.funcoes),
    imports: (rel) => (rel === nomeDoArquivo ? imp : idx(rel)?.imports),
  };
}

function globaisAlcancados(no: ts.Node, busca: Busca, arquivo: string, visitados: Set<string>): Set<string> {
  const achados = new Set<string>();
  const visitar = (n: ts.Node, deArquivo: string): void => {
    if (ts.isIdentifier(n)) {
      if (GLOBAIS_DO_NAVEGADOR.has(n.text)) {
        achados.add(n.text);
        return;
      }
      const local = busca.funcoes(deArquivo)?.get(n.text);
      if (local) {
        const chave = `${deArquivo}#${n.text}`;
        if (!visitados.has(chave)) {
          visitados.add(chave);
          visitar(local, deArquivo);
        }
        return;
      }
      const alvo = busca.imports(deArquivo)?.get(n.text);
      if (alvo) {
        const chave = `${alvo}#${n.text}`;
        if (!visitados.has(chave)) {
          visitados.add(chave);
          const fn = busca.funcoes(alvo)?.get(n.text);
          if (fn) visitar(fn, alvo);
        }
      }
      return;
    }
    ts.forEachChild(n, (filho) => visitar(filho, deArquivo));
  };
  visitar(no, arquivo);
  return achados;
}

export function inicializadoresQueLeemONavegador(
  fonte: string,
  nomeDoArquivo: string,
  fontes: Map<string, string>,
): number[] {
  const busca = buscaCom(fontes, nomeDoArquivo, fonte);
  const arquivo = ts.createSourceFile(nomeDoArquivo, fonte, ts.ScriptTarget.Latest, true);
  const infratoras: number[] = [];

  const visita = (n: ts.Node): void => {
    if (ts.isCallExpression(n)) {
      const e = n.expression;
      const ehUseState =
        (ts.isIdentifier(e) && e.text === "useState") ||
        (ts.isPropertyAccessExpression(e) && e.name.text === "useState");
      const a0 = n.arguments[0];
      if (ehUseState && a0 && (ts.isArrowFunction(a0) || ts.isFunctionExpression(a0))) {
        if (globaisAlcancados(a0, busca, nomeDoArquivo, new Set()).size > 0) {
          infratoras.push(arquivo.getLineAndCharacterOfPosition(n.getStart(arquivo)).line + 1);
        }
      }
    }
    ts.forEachChild(n, visita);
  };
  visita(arquivo);
  return infratoras;
}

describe("o inicializador de useState não lê o navegador", () => {
  const fontes = fontesDoRepositorio();

  it("GUARDA DE VACUIDADE: a varredura alcança o repositório de verdade", () => {
    // Sem este caso, um caminho errado devolveria zero arquivos e a suíte
    // inteira passaria por não ter olhado nada.
    expect(arquivosVigiados().length).toBeGreaterThan(1000);
    expect(fontes.has("app/app/settings/notifications/_client.tsx")).toBe(true);
    expect(fontes.has("lib/notifications/prefs.ts")).toBe(true);
  });

  it("nenhum arquivo de `app|components|lib|hooks` tem inicializador que lê o navegador", () => {
    const violacoes: string[] = [];
    for (const [rel, fonte] of fontes) {
      if (!fonte.includes("useState")) continue;
      for (const linha of inicializadoresQueLeemONavegador(fonte, rel, fontes)) {
        violacoes.push(`${rel}:${linha}`);
      }
    }
    expect(
      violacoes,
      "Inicializador de `useState` que lê o navegador: ele roda de novo na " +
        "hidratação, com `window` de verdade, e o cliente diverge do HTML que " +
        "o servidor mandou. Use `useSyncExternalStore` com um " +
        "`getServerSnapshot` determinístico — ver `lib/theme.tsx`.",
    ).toEqual([]);
  });

  it("CONTROLE POSITIVO: a sonda reprova o padrão do defeito, inclusive através de um import", () => {
    const fonte = [
      '"use client";',
      'import { useState } from "react";',
      'import { lerPrefs } from "@/lib/notifications/prefs";',
      "export function C() {",
      "  const [prefs] = useState(() => lerPrefs());",
      "  return prefs.message.in_app;",
      "}",
    ].join("\n");
    expect(inicializadoresQueLeemONavegador(fonte, "app/fixture.tsx", fontes)).toEqual([5]);
  });

  it("CONTROLE NEGATIVO: o padrão correto do repositório passa", () => {
    const rel = "hooks/ai/useDebugToggle.ts";
    expect(inicializadoresQueLeemONavegador(fontes.get(rel)!, rel, fontes)).toEqual([]);
  });

  it("CONTROLE POSITIVO LOCAL: uma função auxiliar do mesmo arquivo também reprova", () => {
    const fonte = [
      'import { useState } from "react";',
      "function ler() {",
      "  return window.localStorage.getItem('x');",
      "}",
      "export function C() {",
      "  const [v] = useState(() => ler());",
      "  return v;",
      "}",
    ].join("\n");
    expect(inicializadoresQueLeemONavegador(fonte, "app/fixture.tsx", fontes)).toEqual([6]);
  });

  it("CONTROLE NEGATIVO do relógio: `new Date()` NÃO é desta classe", () => {
    // Deliberadamente fora do escopo: meia dúzia de telas inicializa um
    // relógio assim, e nenhuma delas é o defeito do `window`.
    const fonte = [
      'import { useState } from "react";',
      "export function C() {",
      "  const [agora] = useState(() => new Date());",
      "  return agora.toISOString();",
      "}",
    ].join("\n");
    expect(inicializadoresQueLeemONavegador(fonte, "app/fixture.tsx", fontes)).toEqual([]);
  });
});
