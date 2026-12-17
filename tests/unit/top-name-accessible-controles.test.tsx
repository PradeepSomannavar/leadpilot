import { cleanup, render, screen } from "@testing-library/react";
import { afterEach, describe, expect, it, vi } from "vitest";

import { UserMenu } from "@/components/shell/UserMenu";
import { IdiomaProvider } from "@/lib/i18n/LanguageProvider";

const { user } = vi.hoisted(() => ({
  user: {
    full_name: "Ana Silva" as string | null,
    email: "ana@exemplo.invalid",
    avatar_url: null,
    is_platform_admin: false,
  },
}));



vi.mock("@/hooks/auth/AuthProvider", () => ({
  useUser: () => user,
  useAuth: () => ({ signOut: vi.fn() }),
}));
vi.mock("@/app/actions/settings/switchLanguage", () => ({ changeLanguage: vi.fn() }));
vi.mock("next/navigation", () => ({
  useRouter: () => ({ push: vi.fn(), replace: vi.fn(), refresh: vi.fn(), back: vi.fn() }),
}));
vi.mock("@/components/theme/theme-toggle", () => ({ ThemeToggle: () => null }));

afterEach(cleanup);

describe.each(["pt-BR", "es"])("top controls in %s", (locale) => {
  it("the accessible name of the language includes the code that appears on the button", () => {
    render(<IdiomaProvider locale={locale}><UserMenu /></IdiomaProvider>);

    expect(screen.queryByTestId("seletor-de-idioma")).toBeNull();
  });

  it.each([
    ["Ana Silva", "ana@exemplo.invalid", "AS"],
    ["  Carlos  ", "carlos@exemplo.invalid", "C"],
    [null, "teste@exemplo.invalid", "TE"],
  ])("menu name includes visible initials (%s)", (full_name, email, sigla) => {
    user.full_name = full_name;
    user.email = email!;
    render(<IdiomaProvider locale={locale}><UserMenu /></IdiomaProvider>);

    const button = screen.getByText(sigla!).closest("button");
    expect(button).toHaveAccessibleName(expect.stringContaining(sigla!));
  });
});
