import { beforeEach, describe, expect, it, vi } from "vitest";
import { renderToStaticMarkup } from "react-dom/server";

const {
  requireAuthMock,
  resolveActiveOrgMock,
  createClientMock,
  redirectMock,
  notFoundMock,
  lerMock,
} = vi.hoisted(() => ({
  requireAuthMock: vi.fn(),
  resolveActiveOrgMock: vi.fn(),
  createClientMock: vi.fn(),
  redirectMock: vi.fn(),
  notFoundMock: vi.fn(),
  lerMock: vi.fn(),
}));

vi.mock("@/lib/auth/server", () => ({
  requireAuth: requireAuthMock,
  resolveActiveOrg: resolveActiveOrgMock,
}));
vi.mock("@/lib/supabase/server", () => ({ createClient: createClientMock }));
vi.mock("next/navigation", () => ({ redirect: redirectMock, notFound: notFoundMock }));
vi.mock("next/link", () => ({
  default: ({ href, children }: { href: string; children: unknown }) => (
    <a href={typeof href === "string" ? href : ""}>{children as never}</a>
  ),
}));
vi.mock("@/lib/ai/knowledge/conteudo-do-material", () => ({ lerConteudoDoMaterial: lerMock }));

import MaterialPage from "./page";

const ORG_ID = "22222222-2222-4222-8222-222222222222";
const FONTE = "66666666-6666-4666-8666-666666666666";

const MATERIAL_BASE = {
  nome: "Exchange policy",
  tipo: "documento",
  origem: "arquivo",
  itens: null,
  conteudo: "Troca em até 7 dias.",
  total: 1,
  truncado: false,
  motivo: null,
};

async function renderizar(): Promise<string> {
  const el = await MaterialPage({ params: Promise.resolve({ id: FONTE }) });
  return renderToStaticMarkup(el as never);
}

beforeEach(() => {
  vi.clearAllMocks();
  redirectMock.mockImplementation((url: string) => {
    throw new Error(`NEXT_REDIRECT:${url}`);
  });
  createClientMock.mockResolvedValue({ from: vi.fn() });
  requireAuthMock.mockResolvedValue({
    id: "user-1",
    idioma: "pt",
    is_platform_admin: false,
    support: false,
  });
  resolveActiveOrgMock.mockResolvedValue({ orgId: ORG_ID, role: "manager" });
  lerMock.mockResolvedValue({ ok: true, material: MATERIAL_BASE });
});

describe("ler o material na tela (#3059)", () => {
  it("papel manager abre o material e o texto legível chega à tela", async () => {
    const html = await renderizar();

    expect(redirectMock).not.toHaveBeenCalled();
    expect(lerMock).toHaveBeenCalledWith(expect.anything(), { orgId: ORG_ID, sourceId: FONTE });
    expect(html).toContain("Troca em até 7 dias.");
    expect(html).toContain("Exchange policy");
    // A porta de volta para o acervo: sem ela, a página é um beco sem saída.
    expect(html).toContain('href="/app/ai/knowledge/sources"');
  });

  it("o FAQ abre com os rótulos de pergunta e resposta", async () => {
    lerMock.mockResolvedValue({
      ok: true,
      material: {
        ...MATERIAL_BASE,
        tipo: "faq",
        origem: "faq",
        conteudo: null,
        itens: [{ question: "Qual o prazo?", answer: "7 dias." }],
        total: 1,
      },
    });

    const html = await renderizar();

    expect(html).toContain("Qual o prazo?");
    expect(html).toContain("7 dias.");
    const pergunta = html.indexOf("Question");
    const resposta = html.indexOf("Reply");
    expect(pergunta).toBeGreaterThan(-1);
    expect(resposta).toBeGreaterThan(pergunta);
  });

  it("papel abaixo de manager é mandado para /403, e a leitura nem acontece", async () => {
    resolveActiveOrgMock.mockResolvedValue({ orgId: ORG_ID, role: "agent" });

    await expect(MaterialPage({ params: Promise.resolve({ id: FONTE }) })).rejects.toThrow(
      "NEXT_REDIRECT:/403",
    );

    expect(redirectMock).toHaveBeenCalledWith("/403");
    expect(lerMock).not.toHaveBeenCalled();
    expect(notFoundMock).not.toHaveBeenCalled();
  });

  it("material de outra organização (ou inexistente) vira 404, e não tela vazia", async () => {
    lerMock.mockResolvedValue({ ok: false, falha: "nao_encontrado" });

    await MaterialPage({ params: Promise.resolve({ id: FONTE }) });

    expect(notFoundMock).toHaveBeenCalled();
    expect(redirectMock).not.toHaveBeenCalled();
  });
});
