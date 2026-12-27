
import {
  copyFileSync,
  existsSync,
  mkdirSync,
  readFileSync,
  readdirSync,
  rmSync,
  statSync,
} from "node:fs";
import { execFileSync } from "node:child_process";
import { join, relative, sep } from "node:path";

export const SOURCE = ".agents/skills";
export const MIRROR = ".claude/skills";

export const SOURCE_ONLY: readonly string[] = ["agents"];


export function listSkills(root: string): string[] {
  const dir = join(root, SOURCE);
  if (!existsSync(dir)) return [];
  return readdirSync(dir)
    .filter((n) => existsSync(join(dir, n, "SKILL.md")))
    .sort();
}





export function filesOf(dir: string, ignore: readonly string[] = []): string[] {
  const output: string[] = [];
  const walk = (current: string) => {
    for (const nome of readdirSync(current).sort()) {
      const caminho = join(current, nome);
      const rel = relative(dir, caminho).split(sep).join("/");
      if (!rel.includes("/") && ignore.includes(rel)) continue;
      if (statSync(caminho).isDirectory()) walk(caminho);
      else output.push(rel);
    }
  };
  if (existsSync(dir)) walk(dir);
  return output;
}





export function discrepancies(rootLocal: string, nome: string): string[] {
  const fonte = join(rootLocal, SOURCE, nome);
  const espelho = join(rootLocal, MIRROR, nome);
  if (!existsSync(espelho)) return [`${MIRROR}/${nome}: espelho ausente (rode pnpm skills:sync)`];

  const fromSource = filesOf(fonte, SOURCE_ONLY);
  const ofMirror = filesOf(espelho);
  const outputLocal: string[] = [];

  for (const rel of fromSource) {
    const target = join(espelho, rel);
    if (!existsSync(target)) {
      outputLocal.push(`${rel}: falta no espelho`);
      continue;
    }
    if (!readFileSync(join(fonte, rel)).equals(readFileSync(target))) {
      outputLocal.push(`${rel}: conteúdo diferente entre fonte e espelho`);
    }
  }
  for (const rel of ofMirror) {
    if (!fromSource.includes(rel)) outputLocal.push(`${rel}: sobra no espelho (não existe na fonte)`);
  }
  return outputLocal;
}


export function mirror(rootLocal2: string, nome: string): void {
  const fonte = join(rootLocal2, SOURCE, nome);
  const espelho = join(rootLocal2, MIRROR, nome);
  const fromSourceLocal = filesOf(fonte, SOURCE_ONLY);

  for (const rel of filesOf(espelho)) {
    if (!fromSourceLocal.includes(rel)) rmSync(join(espelho, rel));
  }
  for (const rel of fromSourceLocal) {
    const targetLocal = join(espelho, rel);
    mkdirSync(join(targetLocal, ".."), { recursive: true });
    copyFileSync(join(fonte, rel), targetLocal);
  }
}


export function orphanedMirrorSkills(rootLocal3: string): string[] {
  const tracked = execFileSync("git", ["ls-files", MIRROR], { cwd: rootLocal3, encoding: "utf8" })
    .split("\n")
    .filter(Boolean)
    .map((f) => f.split("/")[2])
    .filter((n): n is string => Boolean(n));
  const fonte = new Set(listSkills(rootLocal3));
  return [...new Set(tracked)].filter((n) => !fonte.has(n)).sort();
}
