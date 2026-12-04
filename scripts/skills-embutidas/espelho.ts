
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

export const FONTE = ".agents/skills";
export const ESPELHO = ".claude/skills";

export const SO_NA_FONTE: readonly string[] = ["agents"];


export function listarSkills(root: string): string[] {
  const dir = join(root, FONTE);
  if (!existsSync(dir)) return [];
  return readdirSync(dir)
    .filter((n) => existsSync(join(dir, n, "SKILL.md")))
    .sort();
}





export function arquivosDe(dir: string, ignore: readonly string[] = []): string[] {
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





export function divergencias(rootLocal: string, nome: string): string[] {
  const fonte = join(rootLocal, FONTE, nome);
  const espelho = join(rootLocal, ESPELHO, nome);
  if (!existsSync(espelho)) return [`${ESPELHO}/${nome}: espelho ausente (rode pnpm skills:sync)`];

  const fromSource = arquivosDe(fonte, SO_NA_FONTE);
  const ofMirror = arquivosDe(espelho);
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


export function espelhar(rootLocal2: string, nome: string): void {
  const fonte = join(rootLocal2, FONTE, nome);
  const espelho = join(rootLocal2, ESPELHO, nome);
  const fromSourceLocal = arquivosDe(fonte, SO_NA_FONTE);

  for (const rel of arquivosDe(espelho)) {
    if (!fromSourceLocal.includes(rel)) rmSync(join(espelho, rel));
  }
  for (const rel of fromSourceLocal) {
    const targetLocal = join(espelho, rel);
    mkdirSync(join(targetLocal, ".."), { recursive: true });
    copyFileSync(join(fonte, rel), targetLocal);
  }
}


export function orfasNoEspelho(rootLocal3: string): string[] {
  const tracked = execFileSync("git", ["ls-files", ESPELHO], { cwd: rootLocal3, encoding: "utf8" })
    .split("\n")
    .filter(Boolean)
    .map((f) => f.split("/")[2])
    .filter((n): n is string => Boolean(n));
  const fonte = new Set(listarSkills(rootLocal3));
  return [...new Set(tracked)].filter((n) => !fonte.has(n)).sort();
}
