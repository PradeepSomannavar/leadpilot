import { beforeEach, describe, expect, it, vi } from "vitest";
import { renderToStaticMarkup } from "react-dom/server";

const {
  requireAuthMock,
  resolveActiveOrgMock,
  createClientMock,
  redirectMock,
  notFoundMock,
  lerMock: readMock,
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
vi.mock("@/lib/ai/knowledge/conteudo-do-material", () => ({ lerConteudoDoMaterial: readMock }));

import MaterialPage from "./page";

const ORG_ID = "22222222-2222-4222-8222-222222222222";
const SOURCE = "66666666-6666-4666-8666-666666666666";

const BASE_MATERIAL = {
  nome: "Exchange policy",
  tipo: "documento",
  origem: "arquivo",
  itens: null,
  conteudo: "Troca em até 7 dias.",
  total: 1,
  truncado: false,
  motivo: null,
};

async function renderView(): Promise<string> {
  const el = await MaterialPage({ params: Promise.resolve({ id: SOURCE }) });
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
  readMock.mockResolvedValue({ ok: true, material: BASE_MATERIAL });
});

describe("reading knowledge material on screen (#3059)", () => {
  it("a manager can open the material and read its text on screen", async () => {
    const html = await renderView();

    expect(redirectMock).not.toHaveBeenCalled();
    expect(readMock).toHaveBeenCalledWith(expect.anything(), { orgId: ORG_ID, sourceId: SOURCE });
    expect(html).toContain("Troca em até 7 dias.");
    expect(html).toContain("Exchange policy");
    // Link back to the knowledge base: without it, the page is a dead end.
    expect(html).toContain('href="/app/ai/knowledge/sources"');
  });

  it("the FAQ opens with question and answer labels", async () => {
    readMock.mockResolvedValue({
      ok: true,
      material: {
        ...BASE_MATERIAL,
        tipo: "faq",
        origem: "faq",
        conteudo: null,
        itens: [{ question: "Qual o prazo?", answer: "7 dias." }],
        total: 1,
      },
    });

    const html = await renderView();

    expect(html).toContain("Qual o prazo?");
    expect(html).toContain("7 dias.");
    const questionLabel = html.indexOf("Question");
    const resultResponse = html.indexOf("Reply");
    expect(questionLabel).toBeGreaterThan(-1);
    expect(resultResponse).toBeGreaterThan(questionLabel);
  });

  it("roles below manager are sent to /403 without reading the material", async () => {
    resolveActiveOrgMock.mockResolvedValue({ orgId: ORG_ID, role: "agent" });

    await expect(MaterialPage({ params: Promise.resolve({ id: SOURCE }) })).rejects.toThrow(
      "NEXT_REDIRECT:/403",
    );

    expect(redirectMock).toHaveBeenCalledWith("/403");
    expect(readMock).not.toHaveBeenCalled();
    expect(notFoundMock).not.toHaveBeenCalled();
  });

  it("missing material or material in another organization returns 404, not a blank page", async () => {
    readMock.mockResolvedValue({ ok: false, falha: "nao_encontrado" });

    await MaterialPage({ params: Promise.resolve({ id: SOURCE }) });

    expect(notFoundMock).toHaveBeenCalled();
    expect(redirectMock).not.toHaveBeenCalled();
  });
});
