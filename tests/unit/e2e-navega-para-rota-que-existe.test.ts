import { readdirSync, readFileSync, statSync } from "node:fs";
import { join } from "node:path";

import { describe, expect, it } from "vitest";

const DIR_E2E = "tests/e2e";
const DIR_APP = "app";

const CURINGA = "*";

const AUSENCIA_DELIBERADA = new Map<string, string>([
  ["/404", "error-pages.spec.ts: prova a página de não-encontrado do produto."],
  [
    "/legal/qualquer-outra",
    "error-pages.spec.ts: prova que o vizinho de /legal continua exigindo login — o caminho não pode existir.",
  ],
]);

function rotasServidas(): string[][] {
  const achadas: string[][] = [];
  const andar = (dir: string, segmentos: string[]): void => {
    for (const entrada of readdirSync(dir)) {
      const caminho = join(dir, entrada);
      if (statSync(caminho).isDirectory()) {
        // Grupo de rota não aparece na URL; `@slot` do parallel routing também não.
        const invisivel =
          (entrada.startsWith("(") && entrada.endsWith(")")) || entrada.startsWith("@");
        andar(caminho, invisivel ? segmentos : [...segmentos, entrada]);
      } else if (/^(page|route)\.tsx?$/.test(entrada)) {
        achadas.push(segmentos);
      }
    }
  };
  andar(DIR_APP, []);
  return achadas;
}

/** A URL literal do `goto`, com cada `${…}` virando um segmento-curinga. */
function caminhoDoGoto(literal: string): string | null {
  const comCuringa = literal.replace(/\$\{[^}]*\}/g, CURINGA);
  // `${APP_URL}/app/inbox` e `${url}/login`: o prefixo é a base, não a rota.
  const semBase = comCuringa.startsWith(CURINGA) ? comCuringa.slice(CURINGA.length) : comCuringa;
  if (!semBase.startsWith("/")) return null; // URL absoluta (outro servidor).
  return semBase.split("?")[0]!.split("#")[0]!;
}

function casaSegmento(alvo: string, daRota: string): boolean {
  if (daRota.startsWith("[")) return true; // segmento dinâmico aceita qualquer coisa
  if (alvo.includes(CURINGA)) return false; // `${id}` só casa com segmento dinâmico
  return alvo === daRota;
}

function temDono(caminho: string, rotas: string[][]): boolean {
  const alvo = caminho.split("/").filter(Boolean);
  return rotas.some((rota) => {
    const ultimo = rota[rota.length - 1] ?? "";
    if (ultimo.startsWith("[...") || ultimo.startsWith("[[...")) {
      const fixos = rota.slice(0, -1);
      return alvo.length >= fixos.length && fixos.every((seg, i) => casaSegmento(alvo[i]!, seg));
    }
    if (rota.length !== alvo.length) return false;
    return rota.every((seg, i) => casaSegmento(alvo[i]!, seg));
  });
}

interface Navegacao {
  arquivo: string;
  linha: number;
  caminho: string;
}

function navegacoesDasSpecs(): Navegacao[] {
  const achadas: Navegacao[] = [];
  const specs = readdirSync(DIR_E2E)
    .filter((f) => f.endsWith(".spec.ts"))
    .sort();
  for (const arquivo of specs) {
    const fonte = readFileSync(join(DIR_E2E, arquivo), "utf8");
    for (const m of fonte.matchAll(/\.goto\(\s*(["'`])((?:\\.|(?!\1).)*)\1/g)) {
      const caminho = caminhoDoGoto(m[2]!);
      if (caminho === null) continue;
      achadas.push({ arquivo, linha: fonte.slice(0, m.index).split("\n").length, caminho });
    }
  }
  return achadas;
}

describe("toda navegação de spec e2e aponta para uma rota que existe", () => {
  const rotas = rotasServidas();
  const navegacoes = navegacoesDasSpecs();

  it("acha as rotas e as navegações — sonda vazia mediria nada", () => {
    expect(rotas.length).toBeGreaterThan(50);
    expect(navegacoes.length).toBeGreaterThan(50);
  });

  it("nenhuma spec navega para um caminho que o App Router não serve", () => {
    const orfas = navegacoes
      .filter((n) => !AUSENCIA_DELIBERADA.has(n.caminho))
      .filter((n) => !temDono(n.caminho, rotas))
      .map((n) => `${DIR_E2E}/${n.arquivo}:${n.linha} → ${n.caminho}`);
    expect(orfas).toEqual([]);
  });

  it("a lista de ausências deliberadas não guarda caminho que passou a existir", () => {
    const jaExistem = [...AUSENCIA_DELIBERADA.keys()].filter((c) => temDono(c, rotas));
    expect(jaExistem).toEqual([]);
  });
});
