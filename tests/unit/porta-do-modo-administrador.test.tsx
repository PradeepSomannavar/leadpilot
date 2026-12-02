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
vi.mock("@/hooks/i18n/useT", () => ({ useT: () => (text: string) => text }));
vi.mock("@/components/theme/theme-toggle", () => ({ ThemeToggle: () => null }));
vi.mock("@/components/shell/SeletorDeIdioma", () => ({ SeletorDeIdioma: () => null }));

import { UserMenu } from "@/components/shell/UserMenu";

async function openMenu() {
  const user = userEvent.setup();
  render(<UserMenu />);
  await user.click(screen.getByRole("button", { name: /User menu/i }));
  return { user, porta: await screen.findByTestId("porta-modo-administrador") };
}

describe("admin mode port", () => {
  beforeEach(() => {
    push.mockClear();
  });

  it("the click takes you to the panel in its own way, without depending on the <Link>", async () => {
    const { user, porta: port } = await openMenu();

    await user.click(port);

    expect(push).toHaveBeenCalledTimes(1);
    expect(push).toHaveBeenCalledWith("/admin");
  });

  it("modified click does not push the current tab — the href is the one who opens a new tab", async () => {
    const { porta: port } = await openMenu();



    fireEvent.click(port, { ctrlKey: true });

    expect(push).not.toHaveBeenCalled();
  });
});
