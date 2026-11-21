import { readFileSync } from "node:fs";
import { join } from "node:path";

import { describe, expect, it } from "vitest";

const RAIZ = join(__dirname, "..", "..");
const leia = (rel: string) => readFileSync(join(RAIZ, rel), "utf8");

/** Tira comentário para que uma menção em prosa não satisfaça a cerca. */
const semComentario = (s: string) =>
  s.replace(/\/\*[\s\S]*?\*\//g, "").replace(/\{\s*\/\*[\s\S]*?\*\/\s*\}/g, "");

function imgDoLogoEstaDentroDoChip(fonte: string, classeDoChip: RegExp): boolean {
  const i = fonte.search(classeDoChip);
  if (i < 0) return false;
  const fimDaTag = fonte.indexOf(">", i);
  if (fimDaTag < 0) return false;
  if (fonte[fimDaTag - 1] === "/") return false; // chip auto-fechado: não embrulha nada
  const proximaTag = fonte.slice(fimDaTag + 1).match(/<\s*([A-Za-z][A-Za-z0-9]*)/);
  return proximaTag?.[1] === "img";
}

describe("o logo do operador não some no tema escuro", () => {
  it("a BARRA LATERAL desenha o logo sobre um chip claro quando o tema é escuro", () => {
    const fonte = semComentario(leia("components/shell/Sidebar.tsx"));

    // O chip existe...
    expect(fonte, "sumiu o chip `dark:bg-white` da barra lateral").toMatch(/dark:bg-white/);
    // ...e o `<img>` do logo está DENTRO dele. Sem esta segunda asserção, mover
    // a classe para um irmão deixaria a cerca verde com o logo cru de novo.
    expect(
      imgDoLogoEstaDentroDoChip(fonte, /dark:bg-white/),
      "o `<img>` do logo saiu de dentro do chip `dark:bg-white`",
    ).toBe(true);
  });

  it("a TELA DE ENTRADA desenha o logo sobre o mesmo chip", () => {
    // O login também respeita `data-theme` — o `ThemeProvider` embrulha a raiz
    // inteira (`app/layout.tsx`), a fachada inclusa.
    const fonte = semComentario(leia("app/(public)/layout.tsx"));

    expect(fonte, "sumiu o chip `dark:bg-white` da tela de entrada").toMatch(/dark:bg-white/);
    expect(
      imgDoLogoEstaDentroDoChip(fonte, /dark:bg-white/),
      "o `<img>` do logo saiu de dentro do chip `dark:bg-white`",
    ).toBe(true);
  });

  it("a PRÉVIA da tela de marca mostra o chip na caixa da aparência escura", () => {
    // Aqui a condição não pode ser `dark:` — ver o cabeçalho. Ela é o rótulo da
    // caixa, e o chip é incondicional dentro dela.
    const fonte = semComentario(leia("components/branding/CampoDeLogo.tsx"));

    expect(
      fonte,
      "a prévia da aparência escura voltou a mostrar o logo cru — ela deixa de prever o que o app desenha",
    ).toMatch(/Dark appearance["')\s]*\s*&&\s*!escuroEmVigor\s*\?\s*["'`][^"'`]*bg-white/);
  });

  it("CONTROLE: as três superfícies continuam sendo as três que desenham o logo do operador", () => {
    const SUPERFICIES = [
      "components/shell/Sidebar.tsx",
      "app/(public)/layout.tsx",
      "components/branding/CampoDeLogo.tsx",
    ];
    for (const arquivo of SUPERFICIES) {
      expect(semComentario(leia(arquivo)), `${arquivo} deixou de desenhar o logo`).toMatch(/<img\b/);
    }
  });
});
