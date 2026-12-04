import { describe, expect, it } from "vitest";

import {
  brandingNotices,
  fallbackReasons,
  TRANSLATIONS,
  type ReadReason,
} from "@/lib/branding/linguagem";

const JARGAO_PROHIBITED =
  /\boklch\b|\brampa\b|\bstop\b|ΔE|\bwcag\b|\btoken\b|\bcss\b|var\(--|\baccent\b|\bhex\b|allowlist|serializ|acrom[áa]t|dicromac/i;

function phrases(): string[] {
  return Object.values(TRANSLATIONS).flatMap((t) => (t.modo === "frase" ? [t.texto] : []));
}

describe("translation of brand codes", () => {
  it("the sentence scan is not empty — otherwise the rest proves nothing", () => {
    expect(phrases().length).toBeGreaterThanOrEqual(8);
  });

  it("no sentence carries the engine's internal vocabulary", () => {
    const ruins = phrases().filter((text) => JARGAO_PROHIBITED.test(text));
    expect(ruins, `frase com jargão:\n  ${ruins.join("\n  ")}`).toEqual([]);
  });

  it("jargon regex actually fails — positive control", () => {

    expect(JARGAO_PROHIBITED.test("o accent andou 2 stops na rampa (ΔE alto)")).toBe(true);
  });

  it("every decision not to show something comes with the reason written", () => {
    const mudas = Object.entries(TRANSLATIONS).filter(
      ([, t]) => t.modo !== "frase" && t.porque.trim().length < 40,
    );
    expect(mudas.map(([code]) => code)).toEqual([]);
  });
});

const DESLOCADO_IN_TWO_MODES: ReadReason[] = [
  { codigo: "accent_deslocado", tema: "claro", alvo: "--color-accent" },
  { codigo: "accent_deslocado", tema: "escuro", alvo: "--color-accent" },
];

describe("avisosDaMarca", () => {
  it("says 'darker' when the knob went down the scale and 'brighter' when it went up", () => {
    const notices = brandingNotices(DESLOCADO_IN_TWO_MODES, { claro: 3, escuro: -1 });
    expect(notices.some((a) => /In light mode.*darker than your color/.test(a.texto))).toBe(true);
    expect(notices.some((a) => /In dark mode.*lighter than your color/.test(a.texto))).toBe(true);

    expect(notices.some((a) => a.texto.includes("Your original color is still in the logo"))).toBe(true);
  });

  it("zero distance: the button is the color of the person, and the sentence does not invent adjustment", () => {
    const notices = brandingNotices(DESLOCADO_IN_TWO_MODES, { claro: 3, escuro: 0 });
    expect(notices.some((a) => /In dark mode.*exactly your color/.test(a.texto))).toBe(true);
    expect(notices.some((a) => /In dark mode.*(darker|lighter)/.test(a.texto))).toBe(false);
  });

  it("without any adjustment other than what landed on the color itself, no consolation for the loss that there was no", () => {
    const notices = brandingNotices(
      [{ codigo: "accent_deslocado", tema: "claro", alvo: "--color-accent" }],
      { claro: 0, escuro: 0 },
    );
    expect(notices.some((a) => a.texto.includes("continua no logo"))).toBe(false);
  });

  it("neutral brand: no sentence starts with 'your color', because it doesn't paint anything", () => {
    const notices = brandingNotices(
      [
        ...DESLOCADO_IN_TWO_MODES,
        { codigo: "semantica_deslocada", tema: "claro", alvo: "success" },
        { codigo: "marca_acromatica", tema: null, alvo: null },
      ],
      { claro: null, escuro: null },
    );
    expect(notices).toHaveLength(1);
    expect(notices[0]?.texto).toContain("Your color is a neutral shade (gray, black, or white), and a color like that doesn't highlight anything on the screen.");
    expect(notices.some((a) => a.texto.startsWith("Sua cor ficou parecida"))).toBe(false);
  });

  it("does not promise to remove warning colors — this version does not remove", () => {
    const notices = brandingNotices(
      [
        { codigo: "semantica_deslocada", tema: "claro", alvo: "error" },
        { codigo: "semantica_deslocada", tema: "escuro", alvo: "error" },
        { codigo: "token_nao_serializado", alvo: "error" },
      ],
      { claro: 0, escuro: 0 },
    );
    expect(notices).toHaveLength(1);
    expect(notices[0]?.texto).toContain("In this version it doesn't yet move those shades apart on its own — it's worth checking that warnings are still easy to tell apart.");
    expect(notices[0]?.texto).toContain("erro");
  });

  it("groups the alert colors in a single sentence, ordered", () => {
    const notices = brandingNotices(
      [
        { codigo: "semantica_deslocada", tema: "claro", alvo: "warning" },
        { codigo: "semantica_deslocada", tema: "claro", alvo: "error" },
        { codigo: "redundancia_nao_cromatica_necessaria", tema: "escuro", alvo: "success" },
      ],
      { claro: 0, escuro: 0 },
    );
    expect(notices).toHaveLength(1);
    expect(notices[0]?.texto).toContain("atenção, erro e sucesso");
  });

  it("does not repeat the same sentence when two themes emit the same code", () => {
    const notices = brandingNotices(
      [
        { codigo: "accent_sem_contraste_possivel", tema: "claro", alvo: null },
        { codigo: "accent_sem_contraste_possivel", tema: "escuro", alvo: null },
      ],
      { claro: 0, escuro: 0 },
    );
    expect(notices).toHaveLength(1);
    expect(notices[0]?.tom).toBe("problema");
  });

  it("remains silent in the normal case — color that fit without any adjustment", () => {
    expect(brandingNotices([], { claro: 0, escuro: 0 })).toEqual([]);
  });
});

describe("motivosDoFallback", () => {
  it("translates the format recorded on the column, with and without target glued", () => {


    const notices = fallbackReasons("semente_invalida, papel_desconhecido@--color-brand");
    expect(notices).toHaveLength(2);
    expect(notices.map((a) => a.texto).join(" ")).not.toContain("--color-brand");
    expect(notices.every((a) => a.tom === "problema")).toBe(true);
  });

  it("collapses the three security check codes into one line", () => {
    const notices = fallbackReasons(
      "nome_de_token_invalido, valor_fora_da_allowlist, saida_suspeita",
    );
    expect(notices).toHaveLength(1);
  });

  it("unknown code produces sentence, never silence", () => {


    const notices = fallbackReasons("motivo_de_outra_versao");
    expect(notices).toHaveLength(1);
    expect(notices[0]?.texto).toContain("The system rejected the saved color for a reason this version can't explain.");
  });

  it("no alarm, no line", () => {
    expect(fallbackReasons(null)).toEqual([]);
    expect(fallbackReasons("")).toEqual([]);
  });
});
