import { afterEach, describe, expect, it, vi } from "vitest";
import { cleanup, render, screen } from "@testing-library/react";

vi.mock("@/hooks/i18n/useT", () => ({ useT: () => (text: string) => text }));


vi.mock("next/navigation", () => ({ useRouter: () => ({ refresh: vi.fn() }) }));
vi.mock("sonner", () => ({ toast: { success: vi.fn(), error: vi.fn() } }));
vi.mock("@/app/actions/settings/updateBranding", () => ({ updateBranding: vi.fn() }));
vi.mock("@/components/branding/CampoDeLogo", () => ({ CampoDeLogo: () => null }));
vi.mock("@/components/branding/CampoDoIconeDaAba", () => ({ CampoDoIconeDaAba: () => null }));

import { FormularioDaMarca } from "@/app/admin/(protected)/marca/_form";
import { EstadoDaMarca } from "@/app/admin/(protected)/marca/_estado";
import { derivarMarca, type TokensDoTema } from "@/lib/branding/contraste";
import { REGUA_DO_PRODUTO } from "@/lib/branding/regua-do-produto";

afterEach(cleanup);

const MAIN = derivarMarca("#1c261d", REGUA_DO_PRODUTO);
const SECOND = derivarMarca("#d9ac62", REGUA_DO_PRODUTO);

function reasonDisplayed(tokens: TokensDoTema): string {
  const pair = tokens.pares.find((p) => p.papel === "--color-accent-fg");
  if (!pair) throw new Error("sem o par do texto do botão");
  return `${pair.razao.toFixed(1).replace(".", ",")}:1`;
}

function row(label: string): string {
  const item = screen.getByText(`${label}:`).closest("li");
  if (!item) throw new Error(`sem a linha ${label}`);
  return item.textContent ?? "";
}

function renderLocal(derivadaDark: typeof MAIN | null) {
  render(
    <EstadoDaMarca
      origens={{ nome: "padrao", logoUrl: "padrao", cor: "banco" }}
      definidoNestaTela
      fallbackEm={null}
      fallbackMotivo={null}
      derivada={MAIN}
      derivadaEscura={derivadaDark}
      avisos={[]}
      seriaAplicada
    />,
  );
}

describe("brand contrast card with dark theme color", () => {
  it("the two derivations give different numbers in the dark (otherwise the test won't distinguish anything)", () => {
    expect(reasonDisplayed(SECOND.escuro)).not.toBe(reasonDisplayed(MAIN.escuro));
  });

  it("⭐ with the second color, 'In dark mode' shows the contrast of the second", () => {
    renderLocal(SECOND);
    expect(row("In dark mode")).toContain(reasonDisplayed(SECOND.escuro));
    expect(row("In light mode")).toContain(reasonDisplayed(MAIN.claro));
  });

  it("without the second color, the dark follows the main one, as before", () => {
    renderLocal(null);
    expect(row("In dark mode")).toContain(reasonDisplayed(MAIN.escuro));
  });
});

const FORM_RECORDED = {
  app_name: null,
  logo_url: null,
  logo_path: null,
  accent_hex: "#1c261d",
  accent_dark_hex: "#d9ac62",
  show_powered_by: false,
} as const;

function renderForm(colorMain: string, colorDark: string | null) {
  render(
    <FormularioDaMarca
      gravada={{ ...FORM_RECORDED, accent_hex: colorMain, accent_dark_hex: colorDark }}
      nomeEmVigor="DeskcommCRM"
      logoEmVigor={null}
      logoDoAmbiente={null}
      origens={{ nome: "tela", logoUrl: "tela", cor: "tela" }}
      definidoNestaTela
      fallbackEm={null}
      fallbackMotivo={null}
    />,
  );
}


function tiras(): HTMLElement[] {
  return Array.from(
    document.querySelectorAll<HTMLElement>('[role="img"][aria-label^="Scale of"]'),
  );
}

function tonesOfRemoves(removes: HTMLElement): string[] {
  return Array.from(removes.querySelectorAll<HTMLElement>("[title]")).map((celula) => celula.title);
}


function stepsTagged(removes: HTMLElement): string[] {
  return Array.from(removes.querySelectorAll<HTMLElement>("[title]"))
    .filter((celula) => celula.style.boxShadow !== "")
    .map((celula) => celula.title);
}

describe("strip of brand tones: the scale drawn is that of the color it marks", () => {
  it("the two scales differ in the dark (otherwise the test does not distinguish anything)", () => {
    expect([...SECOND.rampa]).not.toEqual([...MAIN.rampa]);
    expect(SECOND.escuro.accent).not.toBe(MAIN.escuro.accent);
  });

  it("⭐ with the second color, the dark strip draws HER scale and marks its step", () => {
    renderForm("#1c261d", "#d9ac62");

    const all = tiras();


    expect(all).toHaveLength(2);

    const ofMain = all.find((t) => tonesOfRemoves(t).join() === [...MAIN.rampa].join());
    const ofSecond = all.find((t) => tonesOfRemoves(t).join() === [...SECOND.rampa].join());
    if (!ofMain || !ofSecond) throw new Error("as duas escalas não foram desenhadas");



    expect(stepsTagged(ofSecond)).toEqual([SECOND.escuro.accent]);


    expect(stepsTagged(ofMain)).toContain(MAIN.marca);
    expect(stepsTagged(ofMain)).toContain(MAIN.claro.accent);
  });

  it("without the second color, it remains a single strip, on the scale of the main one", () => {
    renderForm("#1c261d", null);

    const [single] = tiras();
    if (!single) throw new Error("a tira não foi desenhada");
    expect(tiras()).toHaveLength(1);
    expect(tonesOfRemoves(single)).toEqual([...MAIN.rampa]);
    expect(stepsTagged(single)).toContain(MAIN.escuro.accent);
  });

  it("the caption and hex do not change: each paper continues with its tone", () => {
    renderForm("#1c261d", "#d9ac62");

    const doDark = screen.getByText("Buttons in dark mode").closest("li");
    if (!doDark) throw new Error("sem a linha do escuro");
    expect(doDark.textContent).toContain(SECOND.escuro.accent);
  });
});
