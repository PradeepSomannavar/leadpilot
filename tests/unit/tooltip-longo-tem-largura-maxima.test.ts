import { readdirSync, readFileSync, statSync } from "node:fs";
import { join } from "node:path";

import { describe, expect, it } from "vitest";

const RAIZ = process.cwd();
const PASTAS = ["app", "components"];
const LIMITE = 80;
const TOOLTIP_UI = "components/ui/tooltip.tsx";

function arquivos(dir: string): string[] {
  const saida: string[] = [];
  for (const nome of readdirSync(dir)) {
    if (nome === "node_modules" || nome === ".next") continue;
    const caminho = join(dir, nome);
    if (statSync(caminho).isDirectory()) saida.push(...arquivos(caminho));
    else if (/\.tsx$/.test(nome)) saida.push(caminho);
  }
  return saida;
}

/** Cada `<TooltipContent …> … </TooltipContent>` do arquivo. */
function blocos(fonte: string): Array<{ abertura: string; corpo: string }> {
  const achados: Array<{ abertura: string; corpo: string }> = [];
  const re = /<TooltipContent([^>]*)>([\s\S]*?)<\/TooltipContent>/g;
  let m: RegExpExecArray | null;
  while ((m = re.exec(fonte)) !== null) achados.push({ abertura: m[1]!, corpo: m[2]! });
  return achados;
}

function textoLiteral(corpo: string): string {
  const deT = [...corpo.matchAll(/\bt\(\s*["'`]([^"'`]+)["'`]/g)].map((x) => x[1]!).join(" ");
  const fora = corpo.replace(/\{[\s\S]*?\}/g, " ").replace(/\s+/g, " ").trim();
  return `${deT} ${fora}`.trim();
}

function classeBase(): string {
  const fonte = readFileSync(join(RAIZ, TOOLTIP_UI), "utf-8").replace(/\/\/[^\n]*/g, " ");
  const bloco = fonte.match(/className=\{cn\(([\s\S]*?)\)\}/);
  if (!bloco) throw new Error(`não achei o className={cn(…)} em ${TOOLTIP_UI}`);
  return [...bloco[1]!.matchAll(/"([^"]*)"/g)].map((m) => m[1]!).join(" ");
}

const TOOLTIPS = arquivos(join(RAIZ, "app"))
  .concat(...PASTAS.slice(1).map((p) => arquivos(join(RAIZ, p))))
  .flatMap((caminho) =>
    blocos(readFileSync(caminho, "utf-8")).map((b) => ({
      arquivo: caminho.slice(RAIZ.length + 1),
      ...b,
      texto: textoLiteral(b.corpo),
    })),
  );

describe("tooltip com frase longa declara largura máxima", () => {
  it("a varredura acha tooltips (controle de vivacidade)", () => {
    // Sem isto, um caminho errado devolveria lista vazia e a regra abaixo
    // passaria sobre nada.
    expect(TOOLTIPS.length).toBeGreaterThanOrEqual(3);
  });

  it(`todo tooltip com mais de ${LIMITE} caracteres de texto literal tem max-w`, () => {
    const semLargura = TOOLTIPS.filter(
      (x) => x.texto.length > LIMITE && !/\bmax-w-/.test(x.abertura),
    ).map((x) => `${x.arquivo}: ${x.texto.length} caracteres`);
    expect(semLargura).toEqual([]);
  });

  it("a classe base do TooltipContent tem largura máxima (é o que cobre o texto de fora do código)", () => {
    const base = classeBase();
    // O teto na base é o único que alcança `{message.error_message}`: o texto
    // vem do provedor, não tem tamanho no código e não tem teto no banco.
    expect(base).toMatch(/\bmax-w-/);
    // Sem quebra de palavra, `overflow-hidden` corta o erro de provedor que não
    // tem espaço nenhum (URL, hash) em vez de quebrar a linha.
    expect(base).toMatch(/\bbreak-words\b/);
  });
});
