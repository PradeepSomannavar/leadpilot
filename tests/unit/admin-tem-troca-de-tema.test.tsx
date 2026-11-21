import { afterEach, describe, expect, it, vi } from "vitest";
import { cleanup, render, screen } from "@testing-library/react";
import userEvent from "@testing-library/user-event";

import { PlatformModeBanner } from "@/components/admin/PlatformModeBanner";
import { ThemeProvider } from "@/lib/theme";

// Mesmo stub local de `lib/theme.test.tsx`: o jsdom não implementa matchMedia,
// e o `ThemeProvider` o consulta para resolver o tema "system".
window.matchMedia = vi.fn().mockImplementation((query: string) => ({
  matches: false,
  media: query,
  addEventListener: vi.fn(),
  removeEventListener: vi.fn(),
})) as unknown as typeof window.matchMedia;

afterEach(() => {
  cleanup();
  try {
    window.localStorage.clear();
  } catch {
    // localStorage indisponível no ambiente — o provider já degrada sozinho.
  }
});

const tarja = () =>
  render(
    <ThemeProvider>
      <PlatformModeBanner />
    </ThemeProvider>,
  );

describe("Admin Plataforma — troca de tema", () => {
  it("a tarja do Modo Plataforma oferece o controle de tema", () => {
    tarja();
    expect(screen.getByRole("button", { name: /^Theme:/i })).toBeInTheDocument();
  });

  it("o controle CICLA de fato — não é um botão decorativo", async () => {
    // Sem isto, um `<Button>` sem `onClick` passaria no caso acima: a guarda
    // mediria a presença de um elemento, não a existência da capacidade.
    const usuario = userEvent.setup();
    tarja();

    const botao = screen.getByRole("button", { name: /^Theme:/i });
    const antes = botao.getAttribute("aria-label");

    await usuario.click(botao);

    const depois = screen
      .getByRole("button", { name: /^Theme:/i })
      .getAttribute("aria-label");
    expect(depois).not.toBe(antes);
  });
});
