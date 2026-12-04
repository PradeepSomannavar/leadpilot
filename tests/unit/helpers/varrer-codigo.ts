import { readdirSync } from "node:fs";
import path from "node:path";

import { relativoEmBarraNormal } from "./caminho";


export const RAIZ_DO_REPO = process.cwd();

const IGNORED = new Set(["node_modules", ".next", "dist", "coverage", ".git"]);

function scan(dir: string): string[] {
  let entries;
  try {
    entries = readdirSync(dir, { withFileTypes: true });
  } catch {
    return [];
  }
  return entries.flatMap((e) => {
    const p = path.join(dir, e.name);
    if (e.isDirectory()) return IGNORED.has(e.name) ? [] : scan(p);
    return /\.tsx?$/.test(e.name) && !/\.test\.tsx?$/.test(e.name) ? [p] : [];
  });
}

export function arquivosDeCodigo(raizes: readonly string[]): string[] {
  return raizes.flatMap((r) => scan(path.join(RAIZ_DO_REPO, r)));
}

export function caminhoRelativo(absoluto: string): string {
  return relativoEmBarraNormal(RAIZ_DO_REPO, absoluto);
}
