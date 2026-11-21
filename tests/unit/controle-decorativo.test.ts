import fs from "node:fs";
import path from "node:path";
import { describe, expect, it } from "vitest";

const RAIZ = process.cwd();

function arquivos(dir: string, ext: RegExp): string[] {
  if (!fs.existsSync(dir)) return [];
  return fs.readdirSync(dir, { withFileTypes: true }).flatMap((e) => {
    const p = path.join(dir, e.name);
    if (e.isDirectory()) return e.name === "node_modules" ? [] : arquivos(p, ext);
    return e.isFile() && ext.test(p) ? [p] : [];
  });
}

interface Controle {
  onde: string;
  prop: string;
}

/** `disabled={!onAlgo}` dentro de `components/**`. */
function controlesQueDependemDeCallback(): Controle[] {
  const out: Controle[] = [];
  for (const arquivo of arquivos(path.join(RAIZ, "components"), /\.tsx$/)) {
    const fonte = fs.readFileSync(arquivo, "utf8");
    const rel = path.relative(RAIZ, arquivo);
    for (const m of fonte.matchAll(/disabled=\{!\s*(on[A-Z][A-Za-z0-9]*)\s*\}/g)) {
      const prop = m[1] as string;
      const linha = fonte.slice(0, m.index ?? 0).split("\n").length;
      // A prop tem de ser OPCIONAL para o padrão existir; obrigatória nunca fica
      // cinza por ausência.
      if (!new RegExp(`\\b${prop}\\?\\s*:`).test(fonte)) continue;
      out.push({ onde: `${rel}:${linha}`, prop });
    }
  }
  return out;
}

/** Toda prop `onAlgo=` passada por alguma tela do PRODUTO. */
function propsLigadasNoProduto(): Set<string> {
  const ligadas = new Set<string>();
  for (const arquivo of arquivos(path.join(RAIZ, "app", "app"), /\.tsx$/)) {
    const fonte = fs.readFileSync(arquivo, "utf8");
    for (const m of fonte.matchAll(/\b(on[A-Z][A-Za-z0-9]*)=\{/g)) ligadas.add(m[1] as string);
  }
  return ligadas;
}

export function ehMudo(tagDoBotao: string, anterior: string): boolean {
  if (/\bonClick\b|\basChild\b|type="submit"/.test(tagDoBotao)) return false;
  if (/\bdisabled\b/.test(tagDoBotao) && /\btitle=/.test(tagDoBotao)) return false;
  if (/<[A-Za-z]*Trigger\b[^>]*\basChild\b[^>]*>\s*$/.test(anterior.trimEnd())) return false;
  return true;
}

function botoesMudos(): Array<{ onde: string }> {
  const out: Array<{ onde: string }> = [];
  for (const arquivo of arquivos(path.join(RAIZ, "components"), /\.tsx$/)) {
    const fonte = fs.readFileSync(arquivo, "utf8");
    const linhas = fonte.split("\n");
    const rel = path.relative(RAIZ, arquivo);
    for (const m of fonte.matchAll(/<Button\b(?:[^>]|\n)*?>/g)) {
      const n = fonte.slice(0, m.index ?? 0).split("\n").length;
      const anterior = linhas.slice(Math.max(0, n - 3), n - 1).join("\n");
      if (ehMudo(m[0], anterior)) out.push({ onde: `${rel}:${n}` });
    }
  }
  return out;
}

/** Botões mudos aceitos, por caminho:linha, com o motivo. Só ENCOLHE. */
const MUDOS_JUSTIFICADOS: Record<string, string> = {};

const CONTROLES = controlesQueDependemDeCallback();
const LIGADAS = propsLigadasNoProduto();

const JUSTIFICADOS: Record<string, string> = {};

describe("nenhum botão fica cinza por falta de fiação", () => {
  it("a varredura enxerga os dois lados (senão ela mede o vazio)", () => {
    expect(CONTROLES.length, "nenhum `disabled={!onAlgo}` encontrado").toBeGreaterThanOrEqual(4);
    expect(LIGADAS.size, "nenhuma callback encontrada em app/app").toBeGreaterThanOrEqual(20);
  });

  it("a sonda exige prop OPCIONAL — obrigatória não fica cinza por ausência", () => {
    expect(/\bonSalvar\?\s*:/.test("  onSalvar?: () => void;")).toBe(true);
    expect(/\bonSalvar\?\s*:/.test("  onSalvar: () => void;")).toBe(false);
  });

  it("nenhum botão é MUDO — sem onClick e sem quem lhe dê comportamento", () => {
    const mudos = botoesMudos().filter((b) => !(b.onde in MUDOS_JUSTIFICADOS));
    expect(
      mudos.map((b) => b.onde),
      "Botão sem `onClick` não fica cinza: ele parece ATIVO, o cursor vira mãozinha, e o " +
        "clique não faz nada — o usuário conclui que o produto está quebrado e não tem o " +
        "que reportar além de \"não acontece nada\". Foi o \"Ver na agenda\" da v1.8.0. " +
        "Ligue o handler, ou desabilite COM o motivo à vista (`disabled` + `title`), que é " +
        "o padrão desta casa.",
    ).toEqual([]);
  });

  it("a sonda de botão mudo distingue as quatro formas legítimas", () => {
    expect(ehMudo('<Button size="sm">Ver</Button>', "")).toBe(true);
    expect(ehMudo('<Button onClick={x}>Ver</Button>', "")).toBe(false);
    expect(ehMudo('<Button asChild><Link href="/x">Ver</Link></Button>', "")).toBe(false);
    expect(ehMudo('<Button type="submit">Salvar</Button>', "")).toBe(false);
    // `disabled` com o motivo à vista é o padrão CORRETO — o controle diz por
    // que não pode, em vez de fingir que pode.
    expect(ehMudo('<Button disabled title="ainda não implementado">X</Button>', "")).toBe(false);
    // E o gatilho que dá o comportamento mora no PAI (`<DropdownMenuTrigger
    // asChild>`), não nos atributos do próprio botão.
    expect(ehMudo('<Button size="sm">Mover…</Button>', "<DropdownMenuTrigger asChild>")).toBe(false);
  });

  it("toda callback que apaga um botão é passada por alguma tela do produto", () => {
    const mortos = CONTROLES.filter(
      (c) => !LIGADAS.has(c.prop) && !(c.prop in JUSTIFICADOS),
    ).map((c) => `${c.onde} → ${c.prop}`);

    expect(
      mortos,
      "Botão com `disabled={!callback}` e NENHUMA tela de `app/app/**` passando a " +
        "callback nasce cinza em toda linha, de toda organização, para sempre — e a " +
        "ausência tem cara de permissão, não de defeito. Este repo já pagou por isso " +
        "três vezes (PR #295 com cinco de uma vez; remarcar/cancelar; realizado/faltou). " +
        "Ligue o fio, ou declare em JUSTIFICADOS com o motivo. Passar a callback só na " +
        "vitrine NÃO conta: ela não liga nada para quem usa o produto.",
    ).toEqual([]);
  });
});
