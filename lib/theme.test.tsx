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
let TREE: React.ReactElement;

beforeEach(async () => {
  window.localStorage.clear();
  stubMatchMedia(false);
  vi.resetModules();
  ({ ThemeProvider } = await import("@/lib/theme"));
  ({ ThemeToggle } = await import("@/components/theme/theme-toggle"));
  TREE = (
    <ThemeProvider>
      <ThemeToggle />
    </ThemeProvider>
  );
}, 30_000);

afterEach(() => {
  document.body.innerHTML = "";
  vi.restoreAllMocks();
});

function renderAsServer(): string {
  const windowReal = globalThis.window;
  // @ts-expect-error — apagar de propósito para `typeof window === "undefined"` ser verdade.
  delete globalThis.window;
  try {
    return renderToStaticMarkup(TREE);
  } finally {
    globalThis.window = windowReal;
  }
}

function renderAsFirstPreviousOfCustomer(): string {
  return renderToStaticMarkup(TREE);
}

describe("Theme agrees between SSR and first client render", () => {
  it("Saved dark theme matches server on first client render", () => {
    window.localStorage.setItem(CHAVE, "dark");

    const ofServer = renderAsServer();
    const ofCustomer = renderAsFirstPreviousOfCustomer();

    expect(ofServer).toContain("Theme: system");
    expect(
      ofCustomer,
      "A primeira renderização do cliente leu o localStorage direto no " +
        "inicializador do useState, produzindo 'Tema: dark' — diferente do " +
        "que o servidor mandou ('Tema: system'). É o hydration mismatch.",
    ).toContain("Theme: system");
    expect(ofCustomer).toBe(ofServer);
  }, 30_000);

  it("Saved light theme also matches server on first client render", () => {
    window.localStorage.setItem(CHAVE, "light");

    const ofServerLocal = renderAsServer();
    const ofCustomerLocal = renderAsFirstPreviousOfCustomer();

    expect(ofCustomerLocal).toBe(ofServerLocal);
  });

  it("VACUITY GUARD: the actual theme appears after the effect", () => {
    window.localStorage.setItem(CHAVE, "dark");
    const container = document.createElement("div");
    document.body.appendChild(container);
    act(() => {
      createRoot(container).render(TREE);
    });
    expect(container.innerHTML).toContain("Theme: dark");
  });
});
