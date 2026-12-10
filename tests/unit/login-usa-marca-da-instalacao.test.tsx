import { renderToStaticMarkup } from "react-dom/server";
import { beforeEach, describe, expect, it, vi } from "vitest";

const mocks = vi.hoisted(() => ({
  marcaDaSaida: vi.fn(),
  createClient: vi.fn(),
}));

vi.mock("@/lib/branding/exit", () => ({ outputBranding: mocks.marcaDaSaida }));
vi.mock("@/lib/supabase/server", () => ({ createClient: mocks.createClient }));
vi.mock("@/lib/i18n/languageAnonimo", () => ({ visitorLanguage: vi.fn(async () => "pt-BR") }));
vi.mock("@/lib/i18n/dicionario", () => ({ translate: (text: string) => text }));
vi.mock("@/components/auth/LoginForm", () => ({ LoginForm: () => null }));
vi.mock("@/components/auth/SignInWithGoogle", () => ({ SignInWithGoogle: () => null }));

describe("installation mark on login screen", () => {
  beforeEach(() => {
    vi.resetModules();
    mocks.marcaDaSaida.mockReset();
    mocks.createClient.mockResolvedValue({
      auth: { getUser: vi.fn(async () => ({ data: { user: null } })) },
    });
  });

  it("shows the name configured at installation, not the old environment value", async () => {
    mocks.marcaDaSaida.mockResolvedValue({ nome: "Marca definida no painel" });
    const { default: LoginPage } = await import("@/app/(public)/login/page");

    const html = renderToStaticMarkup(await LoginPage({ searchParams: Promise.resolve({}) }));

    expect(mocks.marcaDaSaida).toHaveBeenCalledWith(null);
    expect(html).toContain(">Marca definida no painel</p>");
  });
});
