import { existsSync, readFileSync, readdirSync, statSync } from "node:fs";
import { dirname, join, relative, sep } from "node:path";

import ts from "typescript";



const MODULES_OF_FENCE = new Set(["vitest", "typescript", "yaml", "zod"]);
const BUILTINS = new Set(["fs", "path", "child_process", "os", "url", "crypto", "util"]);



const OUT = new Set(["node_modules", "dist", "experiments"]);
const SUITES_OF_OTHER_RUNNER = ["tests/e2e/", "tests/invariants/", "tests/journeys/"];
const EXTENSIONS = ["", ".ts", ".tsx", "/index.ts", "/index.tsx"];


const USES_DOM = /\b(?:document|window|navigator|localStorage|sessionStorage|HTMLElement)\b/;

function isModuleOfFence(especificador: string): boolean {
  if (especificador.startsWith("node:")) return true;
  return MODULES_OF_FENCE.has(especificador) || BUILTINS.has(especificador);
}



export function ehCerca(
  source: string,
  moduleRepoIsFence: (especificador: string) => boolean = () => false,
): boolean {


  return ts
    .preProcessFile(source, true, true)
    .importedFiles.every(
      ({ fileName }) => isModuleOfFence(fileName) || moduleRepoIsFence(fileName),
    );
}

function resolve(root: string, file: string, especificador: string): string | null {
  let base: string;
  if (especificador.startsWith("@/")) base = join(root, especificador.slice(2));
  else if (especificador.startsWith(".")) base = join(dirname(file), especificador);
  else return null;
  const candidate = EXTENSIONS.map((ext) => base + ext).find(
    (c) => /\.tsx?$/.test(c) && existsSync(c) && statSync(c).isFile(),
  );
  return candidate ?? null;
}

function resolveJson(root: string, file: string, especificador: string): boolean {
  let path: string;
  if (especificador.startsWith("@/")) path = join(root, especificador.slice(2));
  else if (especificador.startsWith(".")) path = join(dirname(file), especificador);
  else return false;
  return existsSync(path) && statSync(path).isFile();
}



function classifier(root: string): (file: string) => boolean {
  const memo = new Map<string, boolean>();
  const sort = (file: string): boolean => {
    const known = memo.get(file);
    if (known !== undefined) return known;
    memo.set(file, false);
    const source = readFileSync(file, "utf-8");
    const result =
      !USES_DOM.test(source) &&
      ehCerca(source, (especificador) => {


        if (especificador.endsWith(".json")) return resolveJson(root, file, especificador);
        const target = resolve(root, file, especificador);
        return target !== null && sort(target);
      });
    memo.set(file, result);
    return result;
  };
  return sort;
}

function* filesOfTest(root: string, dir: string): Generator<string> {
  for (const entry of readdirSync(dir, { withFileTypes: true })) {
    if (OUT.has(entry.name) || entry.name.startsWith(".")) continue;
    const path = join(dir, entry.name);
    if (entry.isDirectory()) yield* filesOfTest(root, path);
    else if (/\.test\.tsx?$/.test(entry.name)) yield relative(root, path).replaceAll(sep, "/");
  }
}

function matters(source: string, modules: string[]): boolean {
  return ts.preProcessFile(source, true, true).importedFiles.some(({ fileName }) =>
    modules.includes(fileName),
  );
}



export function selecionarCercas(root: string): string[] {
  const sort = classifier(root);
  return [...filesOfTest(root, root)]
    .filter((f) => !SUITES_OF_OTHER_RUNNER.some((p) => f.startsWith(p)))
    .filter((f) => {
      const source = readFileSync(join(root, f), "utf-8");
      if (ehCerca(source)) return true;
      return matters(source, ["fs", "node:fs"]) && sort(join(root, f));
    })
    .sort();
}
