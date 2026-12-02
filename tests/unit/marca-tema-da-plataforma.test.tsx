import { renderToStaticMarkup } from "react-dom/server";
import { beforeEach, describe, expect, it, vi } from "vitest";

const mocks = vi.hoisted(() => ({
  loadAuthUser: vi.fn(),
  marcaDaInstalacao: vi.fn(),
  cssPersonalizadoDaInstalacao: vi.fn(),
  cssPersonalizadoEscuroDaInstalacao: vi.fn(),
  temasInstaladosDaPlataforma: vi.fn(),
  idDoTemaDaPlataforma: vi.fn(),
}));

vi.mock("next/navigation", () => ({
  useRouter: () => ({ refresh: vi.fn(), push: vi.fn() }),
  notFound: () => {
    throw new Error("notFound");
  },
}));
vi.mock("@/lib/auth/server", () => ({ loadAuthUser: mocks.loadAuthUser }));
vi.mock("@/lib/branding/instalacao", () => ({
  marcaDaInstalacao: mocks.marcaDaInstalacao,
  registrarEstadoDaMarca: vi.fn(),
  motivoDoFallback: () => [],
}));
vi.mock("@/lib/branding/css-personalizado", () => ({
  cssPersonalizadoDaInstalacao: mocks.cssPersonalizadoDaInstalacao,


  cssPersonalizadoEscuroDaInstalacao: mocks.cssPersonalizadoEscuroDaInstalacao,
  validarCssPersonalizado: () => ({ css: null, erro: null, regras: 0, declaracoes: 0 }),
}));
vi.mock("@/lib/extensions/tema-da-plataforma", () => ({
  temasInstaladosDaPlataforma: mocks.temasInstaladosDaPlataforma,
  idDoTemaDaPlataforma: mocks.idDoTemaDaPlataforma,
}));
vi.mock("@/app/admin/(protected)/marca/_form", () => ({
  FormularioDaMarca: () => <form data-testid="formulario-da-marca" />,
}));
vi.mock("@/app/admin/(protected)/marca/_css-personalizado", () => ({
  CssPersonalizado: () => <form data-testid="css-personalizado" />,
}));

import Page from "@/app/admin/(protected)/marca/page";

const THEME = {
  palette: "mist",
  claro: { "--color-bg": "#f6f6f4" },
  escuro: { "--color-bg": "#11151c" },
};

async function renderScreen() {
  return renderToStaticMarkup(await Page());
}

describe("/admin/marca shows the platform theme", () => {
  beforeEach(() => {
    vi.clearAllMocks();
    mocks.loadAuthUser.mockResolvedValue({
      id: "00000000-0000-4000-8000-000000000001",
      is_platform_admin: true,
      locale: "pt-BR",
      support: null,
    });
    mocks.marcaDaInstalacao.mockResolvedValue(null);
    mocks.cssPersonalizadoDaInstalacao.mockResolvedValue("");
    mocks.cssPersonalizadoEscuroDaInstalacao.mockResolvedValue("");
    mocks.idDoTemaDaPlataforma.mockResolvedValue(null);
    mocks.temasInstaladosDaPlataforma.mockResolvedValue([]);
  });

  it("with theme installed, the card appears with the selector", async () => {
    mocks.temasInstaladosDaPlataforma.mockResolvedValue([
      {
        instalacaoId: "11111111-1111-4111-8111-111111111111",
        rotulo: "acme/tema-do-cliente",
        versao: "1.2.0",
        tema: THEME,
      },
    ]);

    const html = await renderScreen();

    expect(html).toContain("Platform theme");
    expect(html).toContain("tema-da-plataforma-escolha");
    expect(html).not.toContain("tema-da-plataforma-sem-extensoes");

    expect(mocks.idDoTemaDaPlataforma).toHaveBeenCalled();
  });

  it("without an extension that offers a theme, the card explains instead of lying", async () => {
    const html = await renderScreen();

    expect(html).toContain("Platform theme");
    expect(html).toContain("tema-da-plataforma-sem-extensoes");
  });
});
