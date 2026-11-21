import { readdirSync } from "node:fs";
import path from "node:path";

import { relativoEmBarraNormal } from "./caminho";

/** Raiz do repo — o vitest roda com cwd na raiz (ver vitest.config.ts). */
export const RAIZ_DO_REPO = process.cwd();

const IGNORADOS = new Set(["node_modules", ".next", "dist", "coverage", ".git"]);

function varrer(dir: string): string[] {
  let entradas;
  try {
    entradas = readdirSync(dir, { withFileTypes: true });
  } catch {
    return []; // diretório inexistente — o chamador prova a não-vacuidade
  }
  return entradas.flatMap((e) => {
    const p = path.join(dir, e.name);
    if (e.isDirectory()) return IGNORADOS.has(e.name) ? [] : varrer(p);
    return /\.tsx?$/.test(e.name) && !/\.test\.tsx?$/.test(e.name) ? [p] : [];
  });
}

export function arquivosDeCodigo(raizes: readonly string[]): string[] {
  return raizes.flatMap((r) => varrer(path.join(RAIZ_DO_REPO, r)));
}

export function caminhoRelativo(absoluto: string): string {
  return relativoEmBarraNormal(RAIZ_DO_REPO, absoluto);
}
