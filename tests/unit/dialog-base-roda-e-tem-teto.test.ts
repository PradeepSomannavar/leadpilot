import { describe, expect, it } from "vitest";
import { execSync } from "node:child_process";
import fs from "node:fs";
import path from "node:path";

const BASE = path.resolve(__dirname, "../../components/ui/dialog.tsx");
const cn = path.resolve(__dirname, "../../lib/utils.ts");

describe("DialogContent base tem teto de altura (#2044)", () => {
  const fonte = fs.readFileSync(BASE, "utf8");

  it("o className BASE limita a altura à janela (max-h de 100dvh − 2rem)", () => {
    expect(fonte).toMatch(/max-h-\[calc\(100dvh-2rem\)\]/);
  });

  it("deixa o conteúdo rolar por dentro quando não cabe (overflow-y-auto)", () => {
    expect(fonte).toMatch(/overflow-y-auto/);
  });

  /** Toda string literal entre aspas duplas do arquivo. */
  const literais = [...fonte.matchAll(/"([^"\n]*)"/g)].map((m) => m[1] ?? "");

  /** A string de classes que carrega TODAS as marcas da base do DialogContent. */
  const ASSINATURA_DA_BASE = ["fixed", "left-[50%]", "top-[50%]", "z-50", "grid"];
  const base = literais.find((literal) => {
    const classes = new Set(literal.split(/\s+/));
    return ASSINATURA_DA_BASE.every((c) => classes.has(c));
  });

  it("o teto está na base compartilhada, e não num diálogo solto", () => {
    // Guarda de vacuidade: sem achar a base, os dois `expect` abaixo passariam
    // num `undefined` e o gate ficaria verde medindo nada.
    expect(base, `nenhuma string reúne ${ASSINATURA_DA_BASE.join(" + ")}`).toBeTruthy();
    const classes = new Set((base ?? "").split(/\s+/));
    expect(classes).toContain("max-h-[calc(100dvh-2rem)]");
    expect(classes).toContain("overflow-y-auto");
  });

  it("mantém o botão de fechar (X) no componente base", () => {
    expect(fonte).toMatch(/DialogPrimitive\.Close/);
    const fechar = literais.find((literal) => {
      const classes = new Set(literal.split(/\s+/));
      return classes.has("absolute") && classes.has("right-4") && classes.has("top-4");
    });
    expect(fechar, "o X do diálogo base perdeu a âncora no canto").toBeTruthy();
  });
});

describe("DialogTitle base quebra identificador longo", () => {
  const fonte = fs.readFileSync(BASE, "utf8");
  const literais = [...fonte.matchAll(/"([^"\n]*)"/g)].map((m) => m[1] ?? "");
  const titulo = literais.find((literal) => {
    const classes = new Set(literal.split(/\s+/));
    return classes.has("text-lg") && classes.has("font-semibold");
  });

  it("o className BASE do título usa overflow-wrap:anywhere", () => {
    expect(titulo, "nenhuma string reúne text-lg + font-semibold").toBeTruthy();
    expect(new Set((titulo ?? "").split(/\s+/))).toContain("[overflow-wrap:anywhere]");
  });
});

describe("o override por diálogo continua valendo (twMerge)", () => {
  it("`cn` mescla com tailwind-merge — classe do caller prevalece", () => {
    const codigoCn = fs.readFileSync(cn, "utf8");
    expect(codigoCn).toMatch(/twMerge/);
  });

  it("o repo ainda tem diálogos com max-h próprio (overrides vivos)", () => {
    // Exemplos citados na issue (#2044). Sanidade: o override continua vivo,
    // então o twMerge do `cn` é o que garante que eles não brigam com a base.
    const componentes = path.resolve(__dirname, "../../components");
    const saida: string = execSync(
      `grep -rlE "max-h-\\[8[5-9]dvh\\]|max-h-\\[9[0-9]dvh\\]" ${componentes} --include="*.tsx" || true`,
      { encoding: "utf8" },
    );
    expect(saida.trim()).not.toBe("");
    expect(saida.trim().split("\n").length).toBeGreaterThanOrEqual(1);
  });
});

describe("a animação de modal respeita quem ancora diferente", () => {
  const css = fs.readFileSync(path.resolve(__dirname, "../../app/globals.css"), "utf8");

  function corpoDoKeyframe(nome: string): string {
    const i = css.indexOf(`@keyframes ${nome}`);
    expect(i, `keyframe ${nome} sumiu`).toBeGreaterThan(-1);
    return css.slice(i, css.indexOf("}\n", css.indexOf("}", css.indexOf("to {", i))) + 1);
  }

  for (const nome of ["ds-modal-entra", "ds-modal-sai"]) {
    it(`${nome} lê o deslocamento de variável, e não de número cravado`, () => {
      const corpo = corpoDoKeyframe(nome);
      expect(
        corpo,
        `${nome} precisa ler --ds-modal-y: sem isso ele sobrescreve o ancoramento de quem abre fora do centro`,
      ).toMatch(/var\(--ds-modal-y/);
      expect(corpo).toMatch(/var\(--ds-modal-x/);
      // O número cravado é exatamente o que causou o defeito da paleta.
      expect(
        /translate:\s*-50%\s+-50%/.test(corpo),
        `${nome} voltou a cravar "-50% -50%" — isso vence o translate de quem ancora diferente`,
      ).toBe(false);
    });
  }

  it("o padrão da variável mantém o diálogo comum centralizado", () => {
    // Quem NÃO declara a variável continua recebendo -50%: a correção não pode
    // ter custado a centralização de todos os outros diálogos do produto.
    expect(corpoDoKeyframe("ds-modal-entra")).toMatch(/var\(--ds-modal-y,\s*-50%\)/);
  });
});

