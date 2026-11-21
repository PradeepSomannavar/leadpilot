import type { ReactElement, ReactNode } from "react";
import { beforeEach, describe, expect, it, vi } from "vitest";

const adminClient = { marcador: "admin-client-do-teste" };
const clienteDaSessao = { marcador: "cliente-da-sessao-do-teste" };
const conexoesDoSeam = [
  { id: "sess-1", apelido: "Sales", status: "FAILED" },
  { id: "sess-2", apelido: "Suporte", status: "SCAN_QR_CODE" },
];
const listarConexoesCaidas = vi.fn(async () => conexoesDoSeam);

vi.mock("@/lib/channels/health", () => ({
  listarConexoesCaidas: (...args: unknown[]) => listarConexoesCaidas(...(args as [])),
}));
vi.mock("@/lib/supabase/admin", () => ({ createAdminClient: () => adminClient }));
vi.mock("@/lib/supabase/server", () => ({ createClient: async () => clienteDaSessao }));
vi.mock("@/lib/auth/server", () => ({
  loadAuthUser: async () => ({
    id: "user-1",
    idioma: "pt-BR",
    is_platform_admin: false,
    support: null,
    organizations: [],
  }),
  resolveActiveOrg: async () => ({ orgId: "org-1", role: "admin", interface_settings: null }),
  isMfaEnrolled: async () => true,
  exigirProvaDeMfa: async () => {},
  requiresMfa: async () => false,
}));
vi.mock("@/lib/auth/vinculo-revogado", () => ({ acessoFoiRevogado: async () => false }));
vi.mock("next/navigation", () => ({
  redirect: (destino: string) => {
    throw new Error(`redirect inesperado para ${destino}`);
  },
}));
vi.mock("next/headers", () => ({
  cookies: async () => ({ get: () => undefined }),
}));
vi.mock("@/lib/branding/instalacao", () => ({ marcaDaInstalacao: async () => ({}) }));
vi.mock("@/lib/branding/organizacao", () => ({
  resolverMarcaDaOrganizacao: () => ({
    name: "Deskcomm",
    logoUrl: null,
    cor: "#000000",
    origens: { nome: "instalacao", logoUrl: "instalacao", cor: "instalacao" },
  }),
}));

Object.assign(adminClient, {
  from: () => ({
    select: () => ({
      eq: () => ({ maybeSingle: async () => ({ data: { onboarded_at: "2026-01-01", status: "active", settings: null } }) }),
    }),
  }),
});

function achar(no: ReactNode, alvo: unknown): ReactElement | null {
  if (!no || typeof no !== "object") return null;
  if (Array.isArray(no)) {
    for (const filho of no) {
      const achado = achar(filho as ReactNode, alvo);
      if (achado) return achado;
    }
    return null;
  }
  const elemento = no as ReactElement<{ children?: ReactNode }>;
  if (elemento.type === alvo) return elemento;
  return achar(elemento.props?.children, alvo);
}

beforeEach(() => {
  listarConexoesCaidas.mockClear();
});

describe("a faixa de conexão caída", () => {
  it("recebe EXATAMENTE o que o seam devolveu — não uma lista montada na tela", async () => {
    const { ConexaoCaidaBanner } = await import("@/components/app/ConexaoCaidaBanner");
    const { default: AppLayout } = await import("@/app/app/layout");

    const arvore = (await AppLayout({ children: null })) as ReactElement;

    const faixa = achar(arvore, ConexaoCaidaBanner) as ReactElement<{
      caidas: unknown;
    }> | null;
    expect(faixa, "o layout não renderizou a faixa de conexão caída").not.toBeNull();
    expect(faixa!.props.caidas).toBe(conexoesDoSeam);
  });

  it("pergunta ao seam com o cliente da SESSÃO e a organização ativa", async () => {
    const { default: AppLayout } = await import("@/app/app/layout");
    await AppLayout({ children: null });

    expect(listarConexoesCaidas).toHaveBeenCalledTimes(1);
    expect(listarConexoesCaidas).toHaveBeenCalledWith(clienteDaSessao, "org-1");
    expect(listarConexoesCaidas).not.toHaveBeenCalledWith(adminClient, "org-1");
  });
});
