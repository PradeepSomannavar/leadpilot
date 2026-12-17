import { readdirSync, readFileSync } from "node:fs";
import { join, posix, resolve } from "node:path";

import ts from "typescript";
import { describe, expect, it } from "vitest";

const ROOT = join(__dirname, "..", "..");
const DIRS = ["app", "components", "lib", "hooks"];

const GLOBAL_BROWSER = new Set([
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


export function watchedFiles(): string[] {
  const output: string[] = [];
  const descend = (dir: string): void => {
    for (const e of readdirSync(join(ROOT, dir), { withFileTypes: true })) {
      if (e.name === "node_modules" || e.name.startsWith(".")) continue;
      const rel = posix.join(dir, e.name);
      if (e.isDirectory()) descend(rel);
      else if (/\.tsx?$/.test(e.name) && !/\.test\.tsx?$/.test(e.name)) output.push(rel);
    }
  };
  for (const d of DIRS) descend(d);
  return output.sort();
}

export function repoSources(): Map<string, string> {
  const map = new Map<string, string>();
  for (const rel of watchedFiles()) map.set(rel, readFileSync(join(ROOT, rel), "utf8"));
  return map;
}


function resolveModule(especificador: string, ofFile: string, sources: Map<string, string>): string | null {
  let base: string;
  if (especificador.startsWith("@/")) base = especificador.slice(2);
  else if (especificador.startsWith(".")) base = posix.join(posix.dirname(ofFile), especificador);
  else return null;
  for (const suffix of [".ts", ".tsx", "/index.ts", "/index.tsx"]) {
    if (sources.has(base + suffix)) return base + suffix;
  }
  return null;
}

type Index = (rel: string) => { funcoes: Map<string, ts.Node>; imports: Map<string, string> } | undefined;

type Search = {
  funcoes: (file: string) => Map<string, ts.Node> | undefined;
  imports: (file: string) => Map<string, string> | undefined;
};

const cacheOfIndex = new WeakMap<Map<string, string>, Index>();

function functionsDoFile(sf: ts.SourceFile): Map<string, ts.Node> {
  const map = new Map<string, ts.Node>();
  for (const st of sf.statements) {
    if (ts.isFunctionDeclaration(st) && st.name && st.body) {
      map.set(st.name.text, st);
    } else if (ts.isVariableStatement(st)) {
      for (const d of st.declarationList.declarations) {
        if (!ts.isIdentifier(d.name) || !d.initializer) continue;
        if (ts.isArrowFunction(d.initializer) || ts.isFunctionExpression(d.initializer)) {
          map.set(d.name.text, d.initializer);
        }
      }
    }
  }
  return map;
}

function importsFile(sf: ts.SourceFile, sources: Map<string, string>): Map<string, string> {
  const map = new Map<string, string>();
  for (const st of sf.statements) {
    if (!ts.isImportDeclaration(st) || !st.importClause) continue;


    if (!ts.isStringLiteral(st.moduleSpecifier)) continue;
    const target = resolveModule(st.moduleSpecifier.text, sf.fileName, sources);
    if (!target) continue;
    const cl = st.importClause;
    if (cl.name) map.set(cl.name.text, target);
    if (cl.namedBindings && ts.isNamedImports(cl.namedBindings)) {
      for (const el of cl.namedBindings.elements) map.set(el.name.text, target);
    }
  }
  return map;
}

function index(sources: Map<string, string>): Index {
  const existing = cacheOfIndex.get(sources);
  if (existing) return existing;

  const byFile = new Map<string, { funcoes: Map<string, ts.Node>; imports: Map<string, string> }>();
  const newValue: Index = (rel) => {
    const ready = byFile.get(rel);
    if (ready) return ready;
    const source = sources.get(rel);
    if (source === undefined) return undefined;
    const file = ts.createSourceFile(rel, source, ts.ScriptTarget.Latest, true);
    const item = { funcoes: functionsDoFile(file), imports: importsFile(file, sources) };
    byFile.set(rel, item);
    return item;
  };
  cacheOfIndex.set(sources, newValue);
  return newValue;
}


function searchWith(sources: Map<string, string>, nameDoFile: string, source: string): Search {
  const idx = index(sources);
  const file = ts.createSourceFile(nameDoFile, source, ts.ScriptTarget.Latest, true);
  const fns = functionsDoFile(file);
  const imp = importsFile(file, sources);
  return {
    funcoes: (rel) => (rel === nameDoFile ? fns : idx(rel)?.funcoes),
    imports: (rel) => (rel === nameDoFile ? imp : idx(rel)?.imports),
  };
}

const bindingCheckers = new WeakMap<ts.SourceFile, ts.TypeChecker>();

function bindingSymbol(node: ts.Identifier): ts.Symbol | undefined {
  const source = node.getSourceFile();
  let checker = bindingCheckers.get(source);
  if (!checker) {
    const options: ts.CompilerOptions = {
      noLib: true,
      noResolve: true,
      types: [],
      target: ts.ScriptTarget.Latest,
      jsx: ts.JsxEmit.Preserve,
    };
    const canonical = (name: string): string => {
      const absolute = resolve(ROOT, name).replaceAll("\\", "/");
      return ts.sys.useCaseSensitiveFileNames ? absolute : absolute.toLowerCase();
    };
    const expected = canonical(source.fileName);
    const host: ts.CompilerHost = {
      ...ts.createCompilerHost(options),
      getCurrentDirectory: () => ROOT,
      getCanonicalFileName: canonical,
      getSourceFile: (name) => canonical(name) === expected ? source : undefined,
      fileExists: (name) => canonical(name) === expected,
      readFile: (name) => canonical(name) === expected ? source.text : undefined,
    };
    checker = ts.createProgram([source.fileName], options, host).getTypeChecker();
    bindingCheckers.set(source, checker);
  }
  return ts.isShorthandPropertyAssignment(node.parent) && node.parent.name === node
    ? checker.getShorthandAssignmentValueSymbol(node.parent)
    : checker.getSymbolAtLocation(node);
}

function runtimeBinding(declaration: ts.Declaration): boolean {
  if (declaration.getSourceFile().isDeclarationFile) return false;
  for (let current: ts.Node | undefined = declaration; current; current = current.parent) {
    if (ts.canHaveModifiers(current) &&
      ts.getModifiers(current)?.some((modifier) => modifier.kind === ts.SyntaxKind.DeclareKeyword)) {
      return false;
    }
  }
  return true;
}

function locallyBound(node: ts.Identifier): boolean {
  return bindingSymbol(node)?.declarations?.some((declaration) =>
    declaration.getSourceFile() === node.getSourceFile() && runtimeBinding(declaration),
  ) ?? false;
}

function globalAchieved(inValue: ts.Node, search: Search, file: string, visitados: Set<string>): Set<string> {
  const achados = new Set<string>();
  const visitar = (n: ts.Node, ofFile: string): void => {
    if (
      (ts.isTypeNode(n) && !ts.isExpressionWithTypeArguments(n)) ||
      ts.isInterfaceDeclaration(n) ||
      ts.isTypeAliasDeclaration(n) ||
      (ts.isHeritageClause(n) && n.token === ts.SyntaxKind.ImplementsKeyword)
    ) return;
    if (
      ts.isPropertyAccessExpression(n) &&
      ts.isIdentifier(n.expression) &&
      n.expression.text === "globalThis" &&
      !locallyBound(n.expression) &&
      GLOBAL_BROWSER.has(n.name.text)
    ) {
      achados.add(n.name.text);
    }
    if (ts.isIdentifier(n)) {
      const parent = n.parent;
      if (
        (ts.isPropertyAccessExpression(parent) && parent.name === n) ||
        (ts.isPropertyAssignment(parent) && parent.name === n) ||
        (ts.isBindingElement(parent) && parent.propertyName === n) ||
        (ts.isMethodDeclaration(parent) && parent.name === n) ||
        (ts.isPropertyDeclaration(parent) && parent.name === n)
      ) return;
      if (GLOBAL_BROWSER.has(n.text) && !locallyBound(n)) {
        achados.add(n.text);
        return;
      }
      if (GLOBAL_BROWSER.has(n.text)) {
        for (const declaration of bindingSymbol(n)?.declarations ?? []) {
          if (ts.isVariableDeclaration(declaration) && declaration.initializer && runtimeBinding(declaration)) {
            const key = `${ofFile}#${n.text}@${declaration.pos}`;
            if (!visitados.has(key)) {
              visitados.add(key);
              visitar(declaration.initializer, ofFile);
            }
          }
        }
      }
      const local = search.funcoes(ofFile)?.get(n.text);
      if (local) {
        const key = `${ofFile}#${n.text}`;
        if (!visitados.has(key)) {
          visitados.add(key);
          visitar(local, ofFile);
        }
        return;
      }
      const target = search.imports(ofFile)?.get(n.text);
      if (target) {
        const key = `${target}#${n.text}`;
        if (!visitados.has(key)) {
          visitados.add(key);
          const fn = search.funcoes(target)?.get(n.text);
          if (fn) visitar(fn, target);
        }
      }
      return;
    }
    ts.forEachChild(n, (child) => visitar(child, ofFile));
  };
  visitar(inValue, file);
  return achados;
}

export function initializersThatReadBrowserState(
  source: string,
  nameDoFile: string,
  sources: Map<string, string>,
): number[] {
  const search = searchWith(sources, nameDoFile, source);
  const file = ts.createSourceFile(nameDoFile, source, ts.ScriptTarget.Latest, true);
  const infratoras: number[] = [];

  const visit = (n: ts.Node): void => {
    if (ts.isCallExpression(n)) {
      const e = n.expression;
      const isUseState =
        (ts.isIdentifier(e) && e.text === "useState") ||
        (ts.isPropertyAccessExpression(e) && e.name.text === "useState");
      const n0 = n.arguments[0];
      if (isUseState && n0 && (ts.isArrowFunction(n0) || ts.isFunctionExpression(n0))) {
        if (globalAchieved(n0, search, nameDoFile, new Set()).size > 0) {
          infratoras.push(file.getLineAndCharacterOfPosition(n.getStart(file)).line + 1);
        }
      }
    }
    ts.forEachChild(n, visit);
  };
  visit(file);
  return infratoras;
}

describe("useState initializer does not read browser", () => {
  const sources = repoSources();

  it("VACUUM GUARD: Scan reaches actual repository", () => {


    expect(watchedFiles().length).toBeGreaterThan(1000);
    expect(sources.has("app/app/settings/notifications/_client.tsx")).toBe(true);
    expect(sources.has("lib/notifications/prefs.ts")).toBe(true);
  });

  it("no `app|components|lib|hooks` file has initializer that reads the browser", () => {
    const violations: string[] = [];
    for (const [rel, source] of sources) {
      if (!source.includes("useState")) continue;
      for (const row of initializersThatReadBrowserState(source, rel, sources)) {
        violations.push(`${rel}:${row}`);
      }
    }
    expect(
      violations,
      "Inicializador de `useState` que lê o navegador: ele roda de novo na " +
        "hidratação, com `window` de verdade, e o cliente diverge do HTML que " +
        "o servidor mandou. Use `useSyncExternalStore` com um " +
        "`getServerSnapshot` determinístico — ver `lib/theme.tsx`.",
    ).toEqual([]);
  });

  it("POSITIVE CONTROL: the probe fails the defect pattern, including through an import", () => {
    const source = [
      '"use client";',
      'import { useState } from "react";',
      'import { readPrefs } from "@/lib/notifications/prefs";',
      "export function C() {",
      "  const [prefs] = useState(() => readPrefs());",
      "  return prefs.message.in_app;",
      "}",
    ].join("\n");
    expect(initializersThatReadBrowserState(source, "app/fixture.tsx", sources)).toEqual([5]);
  });

  it("NEGATIVE CONTROL: correct repository pattern passes", () => {
    const rel = "hooks/ai/useDebugToggle.ts";
    expect(initializersThatReadBrowserState(sources.get(rel)!, rel, sources)).toEqual([]);
  });

  it("LOCAL POSITIVE CONTROL: an auxiliary function from the same file also fails", () => {
    const source = [
      'import { useState } from "react";',
      "function ler() {",
      "  return window.localStorage.getItem('x');",
      "}",
      "export function C() {",
      "  const [v] = useState(() => ler());",
      "  return v;",
      "}",
    ].join("\n");
    expect(initializersThatReadBrowserState(source, "app/fixture.tsx", sources)).toEqual([6]);
  });

  it("Clock NEGATIVE CONTROL: `new Date()` is NOT of this class", () => {


    const source = [
      'import { useState } from "react";',
      "export function C() {",
      "  const [agora] = useState(() => new Date());",
      "  return agora.toISOString();",
      "}",
    ].join("\n");
    expect(initializersThatReadBrowserState(source, "app/fixture.tsx", sources)).toEqual([]);
  });

  it.each([
    "useState(() => { const screen = { valor: 2 }; return screen.valor; });",
    "function read(screen: { valor: number }) { return screen.valor; } useState(() => read({ valor: 2 }));",
    "useState(() => ({ screen: 2, window: 3 }));",
    "useState(() => { const screen = 2; return { screen }; });",
    "useState(() => { const window = { screen: { width: 2 } }; return window.screen.width; });",
  ])("local bindings and property names are not browser globals: %s", (source) => {
    expect(initializersThatReadBrowserState(source, "app/fixture.tsx", sources)).toEqual([]);
  });

  it.each([
    "useState(() => screen.width);",
    "useState(() => window.screen.width);",
    "useState(() => ({ screen }));",
    "function read() { return window.screen.width; } useState(() => read());",
    "function screen() { return window.innerWidth; } useState(() => screen());",
    "useState(() => { { const screen = 2; } return screen.width; });",
    "useState(() => globalThis.screen.width);",
    "useState(() => class extends window.HTMLElement {});",
    "declare const window: { innerWidth: number }; useState(() => window.innerWidth);",
    "const screen = window.screen; useState(() => screen.width);",
  ])("real browser globals remain prohibited: %s", (source) => {
    expect(initializersThatReadBrowserState(source, "app/fixture.tsx", sources)).toEqual([1]);
  });

  it("imported helper bindings do not hide real browser reads", () => {
    const entry = 'import { read } from "@/lib/fixture"; useState(() => read());';
    const safe = new Map([["lib/fixture.ts",
      "export function read() { const screen = { valor: 2 }; return screen.valor; }"]]);
    const unsafe = new Map([["lib/fixture.ts",
      "export function read() { return window.screen.width; }"]]);
    expect(initializersThatReadBrowserState(entry, "app/fixture.tsx", safe)).toEqual([]);
    expect(initializersThatReadBrowserState(entry, "app/fixture.tsx", unsafe)).toEqual([1]);
  });
});
