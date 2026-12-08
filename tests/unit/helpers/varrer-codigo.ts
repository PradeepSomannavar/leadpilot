import { readdirSync } from "node:fs";
import path from "node:path";

import { relativeWithForwardSlashes } from "./caminho";


export const REPO_ROOT = process.cwd();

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

export function sourceFiles(raizes: readonly string[]): string[] {
  return raizes.flatMap((r) => scan(path.join(REPO_ROOT, r)));
}

export function relativePath(absoluto: string): string {
  return relativeWithForwardSlashes(REPO_ROOT, absoluto);
}
