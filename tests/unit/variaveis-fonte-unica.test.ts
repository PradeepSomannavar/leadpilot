import { readFileSync } from "node:fs";
import { join } from "node:path";

import { describe, expect, it } from "vitest";

import { renderTemplate } from "@/lib/automation/template";
import { renderizar } from "@/lib/campanhas/renderizador";
import { interpolateTemplate } from "@/lib/inbox/template-vars";
import { MARCACAO_DE_VARIAVEL, marcacoesNoTexto } from "@/lib/variaveis/resolvedor";

const ROOT = join(__dirname, "..", "..");
const source = (file: string): string => readFileSync(join(ROOT, file), "utf8");

const RESOLVE = "lib/variaveis/resolvedor.ts";
const CATALOG = "lib/variaveis/catalogo.ts";
const SELECTOR = "components/variaveis/SeletorDeVariavel.tsx";
const FIELD = "components/variaveis/CampoComVariaveis.tsx";


const SCREENS: {
  nome: string;
  arquivo: string;
  entrada: string;
  fonteDoCatalogo: string;
}[] = [
  {
    nome: "resposta rápida",
    arquivo: "lib/inbox/template-vars.ts",
    entrada: "interpolateTemplate",
    fonteDoCatalogo: "inbox",
  },
  {
    nome: "automação",
    arquivo: "lib/automation/template.ts",
    entrada: "renderTemplate",
    fonteDoCatalogo: "automacao",
  },
  {
    nome: "follow-up de texto",
    arquivo: "lib/automation/texto-do-followup.ts",
    entrada: "renderizarTextoDeFollowup",
    fonteDoCatalogo: "automacao",
  },
  {
    nome: "campanha",
    arquivo: "lib/campanhas/renderizador.ts",
    entrada: "renderizar",
    fonteDoCatalogo: "campanha",
  },
];

describe("the `{{...}}` marking has an owner", () => {
  it("only the resolver declares the markup regex", () => {
    const suspeitos = [
      "lib/inbox/template-vars.ts",
      "lib/automation/template.ts",
      "lib/automation/texto-do-followup.ts",
      "lib/campanhas/renderizador.ts",
      "lib/channels/meta/variaveis-do-fluxo.ts",
    ];
    for (const file of suspeitos) {
      const text = source(file);
      expect(
        text,
        `${file} voltou a montar a própria regex de marcação — use MARCACAO_DE_VARIAVEL`,
      ).not.toMatch(/new RegExp\(\s*["'`][\s\S]{0,40}\\\{\\\\/);
    }
  });

  it("the resolver exports the markup AND the markup reader, one each", () => {
    const text = source(RESOLVE);
    expect(text.match(/export const MARCACAO_DE_VARIAVEL/g)).toHaveLength(1);
    expect(text.match(/export function marcacoesNoTexto/g)).toHaveLength(1);

    expect(MARCACAO_DE_VARIAVEL.global).toBe(true);
  });

  it("the four screens import the single resolver and delegate to it", () => {
    for (const screen of SCREENS) {
      const text = source(screen.arquivo);
      expect(text, `${screen.arquivo} não usa o resolvedor único`).toContain(
        "@/lib/variaveis/resolvedor",
      );
      expect(text, `${screen.arquivo} usa o resolvedor único`).toContain("resolverVariaveis");

      expect(
        text,
        `${screen.arquivo} ainda substitui ` +
          "`{{...}}` por conta própria — a substituição é do resolvedor",
      ).not.toMatch(/\.replace\(\s*\/[^/]*\\\{\\\{/);
    }
  });

  it("the issue sentence resolves through four doors and ONE rule", () => {

    const phrase = "{{saudacao}}, {{primeiro_nome}}!";
    const now = { instante: new Date("2026-11-05T15:00:00.000Z"), fuso: "America/Sao_Paulo" };
    const contact = { id: "c1", name: "Ana Souza", display_name: null, custom_fields: {} };
    expect(interpolateTemplate(phrase, { name: "Ana Souza" }, now)).toBe("Good afternoon, Ana!");
    expect(
      renderTemplate(phrase, { contact: contact, lead: { custom_fields: {} } }, undefined, now),
    ).toBe("Good afternoon, Ana!");
    expect(
      renderizar(phrase, { nome: "Ana Souza" }, { agora: now.instante, fuso: now.fuso }).texto,
    ).toBe("Good afternoon, Ana!");
  });
});

describe("the list of variables has an owner", () => {
  it("the catalog is the only list; no screen exports yours", () => {
    for (const screen of SCREENS) {
      const text = source(screen.arquivo);
      expect(
        text,
        `${screen.arquivo} exporta uma lista de variáveis própria — isso é o defeito do #3687`,
      ).not.toMatch(/export const VARIAVEIS_DE_[A-Z_]*\s*=\s*\[/);
    }


    expect(source(CATALOG)).toMatch(/export const VARIAVEIS_DO_CATALOGO/);
  });

  it("each screen declares YOUR catalog source, not another's", () => {
    for (const screen of SCREENS) {
      const text = source(screen.arquivo);
      expect(
        text,
        `${screen.arquivo} não diz de qual fonte do catálogo ele fala (${screen.fonteDoCatalogo})`,
      ).toContain(`"${screen.fonteDoCatalogo}"`);
    }
  });

  it("the selector has no list: it reads `entradasDe(fonte)`", () => {
    const text = source(SELECTOR);
    expect(text).toContain("entradasDe(fonte)");
    expect(text, "o seletor voltou a ter lista fixa de variáveis").not.toMatch(
      /\[[\s\S]{0,80}"\{\{/,
    );

    expect(source("lib/variaveis/previa.ts")).toContain("resolverVariaveis");
    expect(source(FIELD)).toContain("SeletorDeVariavel");
  });
});

describe("reading the marking does not change its meaning per screen", () => {
  it("`marcacoesNoTexto` reads path with period, number and reservation", () => {
    expect(marcacoesNoTexto('a {{nome}} b {{lead.campo_1}} c {{email|"x@y"}}')).toEqual([
      "nome",
      "lead.campo_1",
      "email",
    ]);
  });

  it("unmarked text has no markup (and nothing is made up)", () => {
    expect(marcacoesNoTexto("Oi! Tudo bem? { } { { } }")).toEqual([]);
  });
});
