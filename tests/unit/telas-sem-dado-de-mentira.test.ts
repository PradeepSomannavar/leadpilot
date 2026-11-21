import { readdirSync, readFileSync, statSync } from "node:fs";
import path from "node:path";

import { describe, expect, it } from "vitest";

import { relativoEmBarraNormal } from "./helpers/caminho";

const RAIZ = process.cwd();
const AREA_DO_TENANT = path.join(RAIZ, "app/app");

const PROIBIDOS = /(dados-de-mentira|fixtures?|mock|stub|dados-falsos|seed-de-tela)/i;

const PERMITIDOS: Record<string, string> = {};

function arquivosDeTela(dir: string): string[] {
  const achados: string[] = [];
  for (const entrada of readdirSync(dir)) {
    const completo = path.join(dir, entrada);
    if (statSync(completo).isDirectory()) {
      achados.push(...arquivosDeTela(completo));
    } else if (/\.tsx?$/.test(entrada)) {
      achados.push(completo);
    }
  }
  return achados;
}

/** Só o que é IMPORT — a palavra num comentário explicando a regra não conta. */
function importesDe(fonte: string): string[] {
  const alvos: string[] = [];
  const re =
    /(?:import[^"']*from\s*|export[^"']*from\s*|import\s*\(\s*|require\s*\(\s*)["']([^"']+)["']/g;
  let m: RegExpExecArray | null;
  while ((m = re.exec(fonte)) !== null) alvos.push(m[1]!);
  return alvos;
}

/** Resolve `@/x` e `./x` para um arquivo do repo. `null` para pacote externo. */
function resolverLocal(especificador: string, deOndeVeio: string): string | null {
  let base: string;
  if (especificador.startsWith("@/")) base = path.join(RAIZ, especificador.slice(2));
  else if (especificador.startsWith(".")) base = path.resolve(path.dirname(deOndeVeio), especificador);
  else return null;

  for (const tentativa of [
    base,
    `${base}.ts`,
    `${base}.tsx`,
    path.join(base, "index.ts"),
    path.join(base, "index.tsx"),
  ]) {
    try {
      if (statSync(tentativa).isFile()) return tentativa;
    } catch {
      /* não existe: tenta a próxima extensão */
    }
  }
  return null;
}

const ARESTAS = new Map<string, { proibidos: string[]; locais: string[] }>();

function arestasDe(arquivo: string): { proibidos: string[]; locais: string[] } {
  const guardado = ARESTAS.get(arquivo);
  if (guardado) return guardado;
  const arestas = { proibidos: [] as string[], locais: [] as string[] };
  let fonte: string | null = null;
  try {
    fonte = readFileSync(arquivo, "utf8");
  } catch {
    /* não deu para ler: arquivo sem arestas, como antes */
  }
  if (fonte !== null) {
    for (const especificador of importesDe(fonte)) {
      if (PROIBIDOS.test(especificador)) {
        arestas.proibidos.push(`${relativoEmBarraNormal(RAIZ, arquivo)} → ${especificador}`);
        continue;
      }
      const local = resolverLocal(especificador, arquivo);
      if (local) arestas.locais.push(local);
    }
  }
  ARESTAS.set(arquivo, arestas);
  return arestas;
}

function cadeiaDeImports(arquivo: string, vistos = new Set<string>()): string[] {
  if (vistos.has(arquivo)) return [];
  vistos.add(arquivo);
  const { proibidos, locais } = arestasDe(arquivo);
  const achados = [...proibidos];
  for (const local of locais) achados.push(...cadeiaDeImports(local, vistos));
  return achados;
}

describe("tela alcançável não come dado de mentira", () => {
  const arquivos = arquivosDeTela(AREA_DO_TENANT);

  it("a varredura enxerga a área do tenant (senão o verde não vale nada)", () => {
    expect(arquivos.length).toBeGreaterThan(50);
  });

  it("nenhuma tela do tenant CHEGA a uma fixture, nem por caminho indireto", () => {
    const infratores: string[] = [];
    for (const arquivo of arquivos) {
      const rel = relativoEmBarraNormal(RAIZ, arquivo);
      if (PERMITIDOS[rel]) continue;
      // A cadeia inteira, não só o import direto: o caminho provável é a tela
      // importar um componente limpo que importa a fixture.
      const proibidos = cadeiaDeImports(arquivo);
      if (proibidos.length > 0) infratores.push(`${rel}: ${[...new Set(proibidos)].join(" | ")}`);
    }
    expect(
      infratores,
      "Tela do tenant alimentada por dado de mentira. Num produto multi-tenant, " +
        "dado falso PLAUSÍVEL é indistinguível de vazamento — o relato que chega é " +
        '"estou vendo paciente de outra clínica na minha agenda". Caia no estado ' +
        "vazio até a API existir, ou tire a porta do registry com justificativa.",
    ).toEqual([]);
  });

  it("toda exceção explica o porquê", () => {
    for (const [rota, motivo] of Object.entries(PERMITIDOS)) {
      expect(motivo.length, `${rota} está na allowlist sem motivo escrito`).toBeGreaterThan(30);
    }
  });
});
