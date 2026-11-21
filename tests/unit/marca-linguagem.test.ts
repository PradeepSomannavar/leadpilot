import { describe, expect, it } from "vitest";

import {
  avisosDaMarca,
  motivosDoFallback,
  TRADUCOES,
  type MotivoLido,
} from "@/lib/branding/linguagem";

const JARGAO_PROIBIDO =
  /\boklch\b|\brampa\b|\bstop\b|ΔE|\bwcag\b|\btoken\b|\bcss\b|var\(--|\baccent\b|\bhex\b|allowlist|serializ|acrom[áa]t|dicromac/i;

function frases(): string[] {
  return Object.values(TRADUCOES).flatMap((t) => (t.modo === "frase" ? [t.texto] : []));
}

describe("tradução dos códigos da marca", () => {
  it("a varredura de frases não está vazia — senão o resto não prova nada", () => {
    expect(frases().length).toBeGreaterThanOrEqual(8);
  });

  it("nenhuma frase carrega o vocabulário interno do motor", () => {
    const ruins = frases().filter((texto) => JARGAO_PROIBIDO.test(texto));
    expect(ruins, `frase com jargão:\n  ${ruins.join("\n  ")}`).toEqual([]);
  });

  it("o regex de jargão de fato reprova — controle positivo", () => {
    // Sem isto, um regex quebrado devolveria zero achados e pareceria aprovação.
    expect(JARGAO_PROIBIDO.test("o accent andou 2 stops na rampa (ΔE alto)")).toBe(true);
  });

  it("toda decisão de não mostrar algo vem com o porquê escrito", () => {
    const mudas = Object.entries(TRADUCOES).filter(
      ([, t]) => t.modo !== "frase" && t.porque.trim().length < 40,
    );
    expect(mudas.map(([codigo]) => codigo)).toEqual([]);
  });
});

const DESLOCADO_NOS_DOIS_MODOS: MotivoLido[] = [
  { codigo: "accent_deslocado", tema: "claro", alvo: "--color-accent" },
  { codigo: "accent_deslocado", tema: "escuro", alvo: "--color-accent" },
];

describe("avisosDaMarca", () => {
  it("diz 'mais escuro' quando o botão desceu na escala e 'mais claro' quando subiu", () => {
    const avisos = avisosDaMarca(DESLOCADO_NOS_DOIS_MODOS, { claro: 3, escuro: -1 });
    expect(avisos.some((a) => /In light mode.*darker than your color/.test(a.texto))).toBe(true);
    expect(avisos.some((a) => /In dark mode.*lighter than your color/.test(a.texto))).toBe(true);
    // O fecho só aparece quando o botão de fato deixou de ser a cor da pessoa.
    expect(avisos.some((a) => a.texto.includes("Your original color is still in the logo"))).toBe(true);
  });

  it("distância zero: o botão É a cor da pessoa, e a frase não inventa ajuste", () => {
    const avisos = avisosDaMarca(DESLOCADO_NOS_DOIS_MODOS, { claro: 3, escuro: 0 });
    expect(avisos.some((a) => /In dark mode.*exactly your color/.test(a.texto))).toBe(true);
    expect(avisos.some((a) => /In dark mode.*(darker|lighter)/.test(a.texto))).toBe(false);
  });

  it("sem ajuste nenhum além do que pousou na própria cor, não consola de perda que não houve", () => {
    const avisos = avisosDaMarca(
      [{ codigo: "accent_deslocado", tema: "claro", alvo: "--color-accent" }],
      { claro: 0, escuro: 0 },
    );
    expect(avisos.some((a) => a.texto.includes("continua no logo"))).toBe(false);
  });

  it("marca neutra: nenhuma frase começa com 'sua cor', porque ela não pinta nada", () => {
    const avisos = avisosDaMarca(
      [
        ...DESLOCADO_NOS_DOIS_MODOS,
        { codigo: "semantica_deslocada", tema: "claro", alvo: "success" },
        { codigo: "marca_acromatica", tema: null, alvo: null },
      ],
      { claro: null, escuro: null },
    );
    expect(avisos).toHaveLength(1);
    expect(avisos[0]?.texto).toContain("Your color is a neutral shade (gray, black, or white), and a color like that doesn't highlight anything on the screen.");
    expect(avisos.some((a) => a.texto.startsWith("Sua cor ficou parecida"))).toBe(false);
  });

  it("não promete afastar as cores de alerta — esta versão não afasta", () => {
    const avisos = avisosDaMarca(
      [
        { codigo: "semantica_deslocada", tema: "claro", alvo: "error" },
        { codigo: "semantica_deslocada", tema: "escuro", alvo: "error" },
        { codigo: "token_nao_serializado", alvo: "error" },
      ],
      { claro: 0, escuro: 0 },
    );
    expect(avisos).toHaveLength(1);
    expect(avisos[0]?.texto).toContain("In this version it doesn't yet move those shades apart on its own — it's worth checking that warnings are still easy to tell apart.");
    expect(avisos[0]?.texto).toContain("erro");
  });

  it("agrupa as cores de alerta numa frase só, ordenadas", () => {
    const avisos = avisosDaMarca(
      [
        { codigo: "semantica_deslocada", tema: "claro", alvo: "warning" },
        { codigo: "semantica_deslocada", tema: "claro", alvo: "error" },
        { codigo: "redundancia_nao_cromatica_necessaria", tema: "escuro", alvo: "success" },
      ],
      { claro: 0, escuro: 0 },
    );
    expect(avisos).toHaveLength(1);
    expect(avisos[0]?.texto).toContain("atenção, erro e sucesso");
  });

  it("não repete a mesma frase quando dois temas emitem o mesmo código", () => {
    const avisos = avisosDaMarca(
      [
        { codigo: "accent_sem_contraste_possivel", tema: "claro", alvo: null },
        { codigo: "accent_sem_contraste_possivel", tema: "escuro", alvo: null },
      ],
      { claro: 0, escuro: 0 },
    );
    expect(avisos).toHaveLength(1);
    expect(avisos[0]?.tom).toBe("problema");
  });

  it("fica calado no caso normal — cor que coube sem ajuste nenhum", () => {
    expect(avisosDaMarca([], { claro: 0, escuro: 0 })).toEqual([]);
  });
});

describe("motivosDoFallback", () => {
  it("traduz o formato gravado na coluna, com e sem alvo colado", () => {
    // `motivoDoFallback` (lib/branding/instalacao.ts) grava
    // "codigo, codigo@alvo" — o alvo é nome de coisa interna e não vai à tela.
    const avisos = motivosDoFallback("semente_invalida, papel_desconhecido@--color-brand");
    expect(avisos).toHaveLength(2);
    expect(avisos.map((a) => a.texto).join(" ")).not.toContain("--color-brand");
    expect(avisos.every((a) => a.tom === "problema")).toBe(true);
  });

  it("colapsa os três códigos da verificação de segurança numa linha", () => {
    const avisos = motivosDoFallback(
      "nome_de_token_invalido, valor_fora_da_allowlist, saida_suspeita",
    );
    expect(avisos).toHaveLength(1);
  });

  it("código desconhecido produz frase, nunca silêncio", () => {
    // O alarme está aceso. Um bloco de alerta sem nenhuma linha embaixo parece
    // defeito da tela e é onde o operador para de acreditar no alarme.
    const avisos = motivosDoFallback("motivo_de_outra_versao");
    expect(avisos).toHaveLength(1);
    expect(avisos[0]?.texto).toContain("The system rejected the saved color for a reason this version can't explain.");
  });

  it("sem alarme, nenhuma linha", () => {
    expect(motivosDoFallback(null)).toEqual([]);
    expect(motivosDoFallback("")).toEqual([]);
  });
});
