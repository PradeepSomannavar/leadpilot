



import { execFileSync } from "node:child_process";
import fs from "node:fs";
import path from "node:path";

import { calcularBump, type Fragmento, parseFragmento, proximaVersao } from "../lib/release/fragmento";
import { aplicarNoChangelog, montarSecao } from "../lib/release/montar-secao";

const ROOT = path.resolve(__dirname, "..");
const DIR_FRAGMENTS = path.join(ROOT, ".changes");
const CHANGELOG = path.join(ROOT, "CHANGELOG.md");
const REPO = "melgarafael/DeskcommCRM";

const compareUrl = (de: string, forValue: string) => `https://github.com/${REPO}/compare/${de}...${forValue}`;


export function arquivosDeFragmento(dir: string): string[] {
  if (!fs.existsSync(dir)) return [];
  return fs
    .readdirSync(dir)
    .filter((f) => f.endsWith(".md"))
    .sort();
}

function readFragments(dir: string): Fragmento[] {
  const issues: string[] = [];
  const read: Fragmento[] = [];
  for (const file of arquivosDeFragmento(dir)) {
    try {
      read.push(parseFragmento(file, fs.readFileSync(path.join(dir, file), "utf8")));
    } catch (error) {
      issues.push(`  ${file}: ${error instanceof Error ? error.message : String(error)}`);
    }
  }
  if (issues.length > 0) {
    throw new Error(`fragmento(s) inválido(s):\n${issues.join("\n")}`);
  }
  return read;
}





function versionBase(changelog: string): string {
  for (const row of changelog.split("\n")) {
    const m = /^##\s+\[(\d+\.\d+\.\d+)\]/.exec(row);
    if (m?.[1]) return m[1];
  }
  throw new Error("CHANGELOG.md sem nenhuma seção `## [X.Y.Z]`");
}


function largestTagLocal(): string | null {
  try {
    const output = execFileSync("git", ["tag", "--list", "v*.*.*"], { cwd: ROOT, encoding: "utf8" });
    const versions = output
      .split("\n")
      .map((t) => t.trim().replace(/^v/, ""))
      .filter((t) => /^\d+\.\d+\.\d+$/.test(t))
      .sort((a, b) => {
        const [A, B] = [a.split(".").map(Number), b.split(".").map(Number)];
        return (A[0]! - B[0]!) || (A[1]! - B[1]!) || (A[2]! - B[2]!);
      });
    return versions.at(-1) ?? null;
  } catch {
    return null;
  }
}

function today(): string {


  const d = new Date();
  const p = (n: number) => String(n).padStart(2, "0");
  return `${d.getFullYear()}-${p(d.getMonth() + 1)}-${p(d.getDate())}`;
}

function main(argv: readonly string[]): number {
  const writeLocal = argv.includes("--escrever");
  const onlyAVersion = argv.includes("--versao-do-changelog");
  const requestMajor = argv.includes("--major");
  const known = new Set(["--escrever", "--versao-do-changelog", "--major"]);
  const unknown = argv.find((a) => !known.has(a));
  if (unknown) {
    process.stderr.write(`argumento desconhecido: ${unknown}\n`);
    return 2;
  }



  if (onlyAVersion) {
    process.stdout.write(`${versionBase(fs.readFileSync(CHANGELOG, "utf8"))}\n`);
    return 0;
  }

  const fragments = readFragments(DIR_FRAGMENTS);
  const changelog = fs.readFileSync(CHANGELOG, "utf8");
  const base = versionBase(changelog);

  if (fragments.length === 0) {
    const tag = largestTagLocal();


    if (tag && tag !== base) {
      process.stdout.write(`já cortado: ${base} aguarda a tag (última publicada: ${tag})\n`);
      return 0;
    }
    process.stderr.write(
      "nenhum fragmento em `.changes/`: não há versão a cortar.\n" +
        "Todo PR que muda comportamento traz o seu — docs/doctrine/versionamento.md.\n",
    );
    return 1;
  }

  const bump = calcularBump(fragments.map((f) => f.impacto), requestMajor);
  const versao = proximaVersao(base, bump);
  const section = montarSecao(fragments, versao, today());

  process.stdout.write(`${base} + ${bump} = ${versao}  (${fragments.length} fragmento(s))\n`);
  for (const f of fragments) {
    process.stdout.write(`  ${f.impacto.padEnd(16)} ${f.secao.padEnd(11)} ${f.titulo}\n`);
  }

  if (!writeLocal) {
    process.stdout.write("\n(conferência: nada foi escrito — use --escrever)\n");
    return 0;
  }

  fs.writeFileSync(CHANGELOG, aplicarNoChangelog(changelog, section, base, compareUrl));
  for (const f of fragments) fs.rmSync(path.join(DIR_FRAGMENTS, f.arquivo));
  process.stdout.write(`\nCHANGELOG.md atualizado; ${fragments.length} fragmento(s) consumido(s).\n`);
  process.stdout.write("A tag NÃO é criada aqui — ela nasce no CI, do merge do PR de release.\n");
  return 0;
}

if (require.main === module) {
  try {
    process.exit(main(process.argv.slice(2)));
  } catch (errorLocal) {
    process.stderr.write(`${errorLocal instanceof Error ? errorLocal.message : String(errorLocal)}\n`);
    process.exit(1);
  }
}
