import { existsSync, readFileSync, readdirSync, statSync } from "node:fs";
import { dirname, join, relative, sep } from "node:path";

import ts from "typescript";

// Mora na RAIZ, e não em tests/, porque vitest.config.ts o importa e o `next
// build` da imagem Docker typecheca todo `**/*.ts` do contexto — onde `tests/` …
const MODULOS_DE_CERCA = new Set(["vitest", "typescript", "yaml", "zod"]);
const BUILTINS = new Set(["fs", "path", "child_process", "os", "url", "crypto", "util"]);

// Os mesmos diretórios que `vitest.config.ts` exclui (e os ocultos, que o glob
// do vitest também não visita), mais os que só têm teste …
const FORA = new Set(["node_modules", "dist", "experiments"]);
const SUITES_DE_OUTRO_RUNNER = ["tests/e2e/", "tests/invariants/", "tests/journeys/"];
const EXTENSOES = ["", ".ts", ".tsx", "/index.ts", "/index.tsx"];
// O projeto `cercas` roda em `node`: sem `document`/`window`. Import nenhum
// denuncia o módulo que chama `document.execCommand` (lib/clipboard.ts), então …
const USA_DOM = /\b(?:document|window|navigator|localStorage|sessionStorage|HTMLElement)\b/;

function ehModuloDeCerca(especificador: string): boolean {
  if (especificador.startsWith("node:")) return true;
  return MODULOS_DE_CERCA.has(especificador) || BUILTINS.has(especificador);
}

// `moduloDoRepoEhCerca` responde pelos imports de `@/` e relativos; sem ele,
// qualquer import do repositório reprova (a regra direta, sem seguir a cadeia).
export function ehCerca(
  fonte: string,
  moduloDoRepoEhCerca: (especificador: string) => boolean = () => false,
): boolean {
  // O parser do TypeScript, e não uma regex: a regex casava `import … from
  // "@/lib/..."` escrito em COMENTÁRIO (tests/unit/helpers/chave-dinamica.ts) e …
  return ts
    .preProcessFile(fonte, true, true)
    .importedFiles.every(
      ({ fileName }) => ehModuloDeCerca(fileName) || moduloDoRepoEhCerca(fileName),
    );
}

function resolver(raiz: string, arquivo: string, especificador: string): string | null {
  let base: string;
  if (especificador.startsWith("@/")) base = join(raiz, especificador.slice(2));
  else if (especificador.startsWith(".")) base = join(dirname(arquivo), especificador);
  else return null;
  const candidato = EXTENSOES.map((ext) => base + ext).find(
    (c) => /\.tsx?$/.test(c) && existsSync(c) && statSync(c).isFile(),
  );
  return candidato ?? null;
}

function resolverJson(raiz: string, arquivo: string, especificador: string): boolean {
  let caminho: string;
  if (especificador.startsWith("@/")) caminho = join(raiz, especificador.slice(2));
  else if (especificador.startsWith(".")) caminho = join(dirname(arquivo), especificador);
  else return false;
  return existsSync(caminho) && statSync(caminho).isFile();
}

// Memo por caminho absoluto. Ciclo conta como NÃO cerca (o valor provisório é
// `false`): conservador — no pior caso o teste fica no `produto`, mais lento.
function classificador(raiz: string): (arquivo: string) => boolean {
  const memo = new Map<string, boolean>();
  const classificar = (arquivo: string): boolean => {
    const conhecido = memo.get(arquivo);
    if (conhecido !== undefined) return conhecido;
    memo.set(arquivo, false);
    const fonte = readFileSync(arquivo, "utf-8");
    const resultado =
      !USA_DOM.test(fonte) &&
      ehCerca(fonte, (especificador) => {
        // JSON é dado puro (sem código nem DOM): o catálogo de tradução `en.json`
        // não pode tirar da seleção quem importa a camada de i18n.
        if (especificador.endsWith(".json")) return resolverJson(raiz, arquivo, especificador);
        const alvo = resolver(raiz, arquivo, especificador);
        return alvo !== null && classificar(alvo);
      });
    memo.set(arquivo, resultado);
    return resultado;
  };
  return classificar;
}

function* arquivosDeTeste(raiz: string, dir: string): Generator<string> {
  for (const entrada of readdirSync(dir, { withFileTypes: true })) {
    if (FORA.has(entrada.name) || entrada.name.startsWith(".")) continue;
    const caminho = join(dir, entrada.name);
    if (entrada.isDirectory()) yield* arquivosDeTeste(raiz, caminho);
    else if (/\.test\.tsx?$/.test(entrada.name)) yield relative(raiz, caminho).replaceAll(sep, "/");
  }
}

function importa(fonte: string, modulos: string[]): boolean {
  return ts.preProcessFile(fonte, true, true).importedFiles.some(({ fileName }) =>
    modulos.includes(fileName),
  );
}

// A regra transitiva só vale para teste que LÊ o repositório (importa `fs`):
// é a guarda estrutural que reprova PR.
export function selecionarCercas(raiz: string): string[] {
  const classificar = classificador(raiz);
  return [...arquivosDeTeste(raiz, raiz)]
    .filter((f) => !SUITES_DE_OUTRO_RUNNER.some((p) => f.startsWith(p)))
    .filter((f) => {
      const fonte = readFileSync(join(raiz, f), "utf-8");
      if (ehCerca(fonte)) return true;
      return importa(fonte, ["fs", "node:fs"]) && classificar(join(raiz, f));
    })
    .sort();
}
