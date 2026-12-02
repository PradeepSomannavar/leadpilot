
import { describe, expect, it } from "vitest";

import { derivarMarca } from "@/lib/branding/contraste";
import { avisosDaMarca } from "@/lib/branding/linguagem";
import {
  cssDaMarca,
  ESCOPO_DA_INSTALACAO,
  ESCOPO_DA_ORGANIZACAO,
  type EscopoDaMarca,
} from "@/lib/branding/css";
import { REGUA_DO_PRODUTO } from "@/lib/branding/regua-do-produto";
import {
  camadaDaInstalacao,
  camadaDaOrganizacao,
  resolverMarca,
  type CamadaDeMarca,
} from "@/lib/branding/resolve";


const SEMENTE_LIGHT = "#1c261d";

const SEMENTE_DARK = "#d9ac62";


const DARK_OF_TODAY = "#8a948b";


const DARK_OF_SECOND = derivarMarca(SEMENTE_DARK, REGUA_DO_PRODUTO).escuro.accent;

type Case = {
  readonly rotulo: string;
  readonly escopo: EscopoDaMarca;
  readonly camada: (row: {
    accent_hex: string | null;
    accent_dark_hex: string | null;
  }) => CamadaDeMarca;
};

const CASES: readonly Case[] = [
  {
    rotulo: "escopo da instalação",
    escopo: ESCOPO_DA_INSTALACAO,
    camada: (row) => camadaDaInstalacao(row),
  },
  {
    rotulo: "escopo da organização",
    escopo: ESCOPO_DA_ORGANIZACAO,
    camada: (row) => camadaDaOrganizacao(row),
  },
];


function blocks(css: string | null): { claro: string; escuro: string } {
  expect(css, "o CSS da marca foi recusado pela allowlist").not.toBeNull();
  const cut = (css as string).indexOf("\n}\n");
  expect(cut, "esperava exatamente dois blocos (claro e escuro)").toBeGreaterThan(0);
  return { claro: (css as string).slice(0, cut), escuro: (css as string).slice(cut) };
}


function tokens(block: string): string[] {
  return [...block.matchAll(/^\s{2}(--[\w-]+):/gm)].map((m) => m[1] ?? "");
}

function colorOf(layer: CamadaDeMarca) {
  return resolverMarca([layer], REGUA_DO_PRODUTO).cor;
}

describe("brand color in dark theme (#2482)", () => {
  for (const caseValue of CASES) {
    describe(caseValue.rotulo, () => {
      it("without the second color, the CSS remains as it is today — both cases in the table", () => {
        const css = cssDaMarca(colorOf(caseValue.camada({ accent_hex: SEMENTE_LIGHT, accent_dark_hex: null })), caseValue.escopo).css;
        const { claro: light, escuro: dark } = blocks(css);



        expect(light).toContain("--color-accent: #1c261d;");
        expect(dark).toContain(`--color-accent: ${DARK_OF_TODAY};`);

        expect(light).toContain("--color-brand: #1c261d;");
        expect(dark).toContain("--color-brand: #1c261d;");
      });

      it("with both, the light uses the first and the dark derives from the second", () => {
        const css = cssDaMarca(colorOf(caseValue.camada({ accent_hex: SEMENTE_LIGHT, accent_dark_hex: SEMENTE_DARK })), caseValue.escopo).css;
        const { claro: light, escuro: dark } = blocks(css);



        expect(light).toContain("--color-accent: #1c261d;");
        expect(dark).toContain(`--color-accent: ${DARK_OF_SECOND};`);
        expect(dark).not.toContain(DARK_OF_TODAY);

        expect(light).not.toContain(SEMENTE_DARK);

        expect(dark).toContain("--color-brand: #1c261d;");
      });

      it("both blocks continue declaring the SAME set of tokens", () => {
        const css = cssDaMarca(colorOf(caseValue.camada({ accent_hex: SEMENTE_LIGHT, accent_dark_hex: SEMENTE_DARK })), caseValue.escopo).css;
        const { claro: light, escuro: dark } = blocks(css);
        expect(tokens(dark)).toEqual(tokens(light));
        expect(tokens(light).length).toBeGreaterThan(0);
      });

      it("the second color paints the same as the first when the two are the same", () => {


        const css = cssDaMarca(colorOf(caseValue.camada({ accent_hex: SEMENTE_LIGHT, accent_dark_hex: SEMENTE_LIGHT })), caseValue.escopo).css;
        const { escuro: dark } = blocks(css);
        expect(dark).toContain("--color-accent: #8a948b;");
      });
    });
  }

  it("the second seed does not change the brand resolved without any darkness", () => {
    const withoutSecond = colorOf(caseWithoutSecond());
    expect(withoutSecond?.corEscura ?? null).toBeNull();
  });
});

describe("what the system adjusted, with both colors (#2482)", () => {
  const sigla = (layer: CamadaDeMarca) =>
    resolverMarca([layer], REGUA_DO_PRODUTO).motivos.map((m) => `${m.codigo}|${m.tema}|${m.alvo}`);
  const texts = (layer: CamadaDeMarca) =>
    avisosDaMarca(resolverMarca([layer], REGUA_DO_PRODUTO).motivos, { claro: 0, escuro: 0 })
      .map((a) => a.texto)
      .join("\n");

  for (const caseValue of CASES) {
    describe(caseValue.rotulo, () => {
      it("green + amber: only the dark of the amber speaks, and no error or success alerts are left", () => {
        const layer = caseValue.camada({ accent_hex: SEMENTE_LIGHT, accent_dark_hex: SEMENTE_DARK });
        expect(sigla(layer)).toEqual(["accent_deslocado|escuro|--color-accent"]);
        expect(texts(layer)).not.toMatch(/erro|sucesso/);
      });

      it("purple + gray: neutral color warning is from DARK MODE, never main color", () => {
        const layer = caseValue.camada({ accent_hex: "#7a5cd6", accent_dark_hex: "#333333" });
        expect(sigla(layer)).toEqual([
          "accent_deslocado|claro|--color-accent",
          "cor_escura_acromatica|escuro|--color-accent",
        ]);
        const text = texts(layer);
        expect(text).toContain("The dark mode color is a neutral tone (gray, black or white), and a color like that doesn't highlight anything on screen.");
        expect(text).not.toContain("reservada ao logo");
        expect(text).not.toMatch(/atenção|erro|sucesso/);
      });

      it("control: without the second color, the motifs are those of the main color alone", () => {


        expect(sigla(caseValue.camada({ accent_hex: SEMENTE_LIGHT, accent_dark_hex: null }))).toEqual([
          "accent_deslocado|escuro|--color-accent",
          "redundancia_nao_cromatica_necessaria|escuro|success",
        ]);
      });
    });
  }
});


function caseWithoutSecond(): CamadaDeMarca {
  return camadaDaInstalacao({ accent_hex: SEMENTE_LIGHT });
}
