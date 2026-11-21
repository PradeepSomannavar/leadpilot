import { act } from "react";
import { createRoot } from "react-dom/client";
import { renderToStaticMarkup } from "react-dom/server";
import { afterEach, beforeEach, describe, expect, it, vi } from "vitest";

import { STORAGE_KEY as CHAVE } from "@/lib/theme";
import type { ThemeProvider as ThemeProviderType } from "@/lib/theme";
import type { ThemeToggle as ThemeToggleType } from "@/components/theme/theme-toggle";

vi.mock("react-hotkeys-hook", () => ({ useHotkeys: () => {} }));

function stubMatchMedia(prefersDark: boolean) {
  window.matchMedia = vi.fn().mockImplementation((query: string) => ({
    matches: query.includes("dark") && prefersDark,
    media: query,
    addEventListener: vi.fn(),
    removeEventListener: vi.fn(),
  })) as unknown as typeof window.matchMedia;
}

let ThemeProvider: typeof ThemeProviderType;
let ThemeToggle: typeof ThemeToggleType;
let ARVORE: React.ReactElement;

beforeEach(async () => {
  window.localStorage.clear();
  stubMatchMedia(false);
  vi.resetModules();
  ({ ThemeProvider } = await import("@/lib/theme"));
  ({ ThemeToggle } = await import("@/components/theme/theme-toggle"));
  ARVORE = (
    <ThemeProvider>
      <ThemeToggle />
    </ThemeProvider>
  );
}, 30_000);

afterEach(() => {
  document.body.innerHTML = "";
  vi.restoreAllMocks();
});

/** O que o servidor Node (sem `window`) produz — `renderToStaticMarkup` nunca roda efeito. */
function renderizarComoServidor(): string {
  const janelaReal = globalThis.window;
  // @ts-expect-error — apagar de propósito para `typeof window === "undefined"` ser verdade.
  delete globalThis.window;
  try {
    return renderToStaticMarkup(ARVORE);
  } finally {
    globalThis.window = janelaReal;
  }
}

/** O que a PRIMEIRA renderização do cliente produz — mesma chamada, `window` de verdade. */
function renderizarComoPrimeiraPassadaDoCliente(): string {
  return renderToStaticMarkup(ARVORE);
}

describe("o tema não diverge entre o SSR e a primeira renderização do cliente", () => {
  it("com tema salvo 'dark', a primeira passada do cliente bate com o servidor", () => {
    window.localStorage.setItem(CHAVE, "dark");

    const doServidor = renderizarComoServidor();
    const doCliente = renderizarComoPrimeiraPassadaDoCliente();

    expect(doServidor).toContain("Theme: system");
    expect(
      doCliente,
      "A primeira renderização do cliente leu o localStorage direto no " +
        "inicializador do useState, produzindo 'Tema: dark' — diferente do " +
        "que o servidor mandou ('Tema: system'). É o hydration mismatch.",
    ).toContain("Theme: system");
    expect(doCliente).toBe(doServidor);
  }, 30_000);

  it("com tema salvo 'light', a primeira passada do cliente também bate", () => {
    window.localStorage.setItem(CHAVE, "light");

    const doServidor = renderizarComoServidor();
    const doCliente = renderizarComoPrimeiraPassadaDoCliente();

    expect(doCliente).toBe(doServidor);
  });

  it("GUARDA DE VACUIDADE: depois do efeito, o tema real aparece", () => {
    window.localStorage.setItem(CHAVE, "dark");
    const container = document.createElement("div");
    document.body.appendChild(container);
    act(() => {
      createRoot(container).render(ARVORE);
    });
    expect(container.innerHTML).toContain("Theme: dark");
  });
});
