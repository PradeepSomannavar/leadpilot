import { fireEvent, render, screen } from "@testing-library/react";
import userEvent from "@testing-library/user-event";
import { beforeEach, describe, expect, it, vi } from "vitest";

const push = vi.hoisted(() => vi.fn());
const signOut = vi.hoisted(() => vi.fn());

vi.mock("next/navigation", () => ({
  useRouter: () => ({ push, replace: vi.fn(), refresh: vi.fn(), back: vi.fn() }),
}));
vi.mock("@/hooks/auth/AuthProvider", () => ({
  useUser: () => ({
    full_name: "E2E Dono do Servidor",
    email: "e2e-dono@deskcomm.test",
    avatar_url: null,
    is_platform_admin: true,
  }),
  useAuth: () => ({ signOut }),
}));
vi.mock("@/hooks/i18n/useT", () => ({ useT: () => (texto: string) => texto }));
vi.mock("@/components/theme/theme-toggle", () => ({ ThemeToggle: () => null }));
vi.mock("@/components/shell/SeletorDeIdioma", () => ({ SeletorDeIdioma: () => null }));

import { UserMenu } from "@/components/shell/UserMenu";

async function abrirOMenu() {
  const user = userEvent.setup();
  render(<UserMenu />);
  await user.click(screen.getByRole("button", { name: /User menu/i }));
  return { user, porta: await screen.findByTestId("porta-modo-administrador") };
}

describe("porta do modo administrador", () => {
  beforeEach(() => {
    push.mockClear();
  });

  it("o clique leva ao painel por caminho próprio, sem depender do <Link>", async () => {
    const { user, porta } = await abrirOMenu();

    await user.click(porta);

    expect(push).toHaveBeenCalledTimes(1);
    expect(push).toHaveBeenCalledWith("/admin");
  });

  it("clique modificado não empurra a aba atual — quem abre aba nova é o href", async () => {
    const { porta } = await abrirOMenu();

    // ⌘/Ctrl+clique: o navegador cumpre o href numa aba nova. Empurrar a aba
    // atual aqui faria a pessoa perder a tela em que estava.
    fireEvent.click(porta, { ctrlKey: true });

    expect(push).not.toHaveBeenCalled();
  });
});
