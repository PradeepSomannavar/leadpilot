// app/app/leads/[id]/pagina/rota-da-pagina-do-negocio.test.tsx
import { afterEach, describe, expect, it, vi } from "vitest";

const {
  requireAuthMock,
  resolveActiveOrgMock,
  notFoundMock,
  redirectMock,
  eqMock,
  orderMock,
  limitMock,
  maybeSingleMock,
  paginaMock: pageMock,
} = vi.hoisted(() => ({
  requireAuthMock: vi.fn(),
  resolveActiveOrgMock: vi.fn(),
  notFoundMock: vi.fn(),
  redirectMock: vi.fn(),
  eqMock: vi.fn(),
  orderMock: vi.fn(),
  limitMock: vi.fn(),
  maybeSingleMock: vi.fn(),
  paginaMock: vi.fn(() => null),
}));

vi.mock("next/navigation", () => ({
  notFound: notFoundMock,
  redirect: redirectMock,
  useRouter: () => ({ push: vi.fn(), replace: vi.fn(), refresh: vi.fn() }),
  usePathname: () => "/app/leads/l-1/pagina",
  useSearchParams: () => new URLSearchParams(),
}));

vi.mock("@/lib/auth/server", () => ({
  requireAuth: requireAuthMock,
  resolveActiveOrg: resolveActiveOrgMock,
}));

const chain = {
  eq: eqMock,
  order: orderMock,
  limit: limitMock,
  maybeSingle: maybeSingleMock,
};

vi.mock("@/lib/supabase/server", () => ({
  createClient: async () => ({
    from: () => ({ select: () => chain }),
  }),
}));

// The full page is client-side and loads dossier blocks: the subject here is the
// ROUTE (what it finds, what it returns), not the layout.
vi.mock("./_pagina", () => ({ PaginaDoNegocio: pageMock }));

import { CHAVE_PROVA_NASCIMENTO_META } from "@/lib/leads/prova-meta-lead-submitted";

import LeadPage from "./page";

afterEach(() => vi.clearAllMocks());

function prepareSession() {
  maybeSingleMock.mockReset();
  eqMock.mockReset();
  orderMock.mockReset();
  limitMock.mockReset();
  requireAuthMock.mockResolvedValue({ id: "u-1" });
  resolveActiveOrgMock.mockResolvedValue({ orgId: "org-1", role: "admin" });
  eqMock.mockReturnValue(chain);
  orderMock.mockReturnValue(chain);
  limitMock.mockReturnValue(chain);
  // In Next, `notFound()` THROWS — execution stops there. A silent mock
  // would let the page continue, making the test measure the mock.
  notFoundMock.mockImplementation(() => {
    throw new Error("NEXT_NOT_FOUND");
  });
}

describe("#4151 — the full deal page route RENDERS", () => {
  it("mounts the deal page instead of redirecting to the board", async () => {
    prepareSession();
    maybeSingleMock
      .mockResolvedValueOnce({ data: { id: "l-1", title: "Viagem Rio", pipeline_id: "p-1" } })
      .mockResolvedValueOnce({ data: { id: "p-1", name: "Comercial", settings: {} } })
      .mockResolvedValueOnce({ data: null });

    const el = (await LeadPage({ params: Promise.resolve({ id: "l-1" }) })) as unknown as {
      type: unknown;
      props: { lead: { id: string; title: string }; voltarHref: string };
    };

    expect(redirectMock).not.toHaveBeenCalled();
    expect(notFoundMock).not.toHaveBeenCalled();
    // The deal page is what the route RETURNS — there is no `redirect` here.
    expect(el.type).toBe(pageMock);
    expect(el.props.lead.id).toBe("l-1");
    expect(el.props.lead.title).toBe("Viagem Rio");
    // Without `?voltar=` (a direct link), back leads to THIS deal's board.
    expect(el.props.voltarHref).toBe("/app/pipelines/p-1");
  });

  it("the source board's `?voltar=` reaches the page and is validated", async () => {
    prepareSession();
    maybeSingleMock
      .mockResolvedValueOnce({ data: { id: "l-1", title: "Viagem Rio", pipeline_id: "p-1" } })
      .mockResolvedValueOnce({ data: { id: "p-1", name: "Comercial", settings: {} } })
      .mockResolvedValueOnce({ data: null });

    const el = (await LeadPage({
      params: Promise.resolve({ id: "l-1" }),
      searchParams: Promise.resolve({ voltar: "/app/pipelines/p-1?tag=quente" }),
    })) as unknown as { props: { voltarHref: string } };

    expect(el.props.voltarHref).toBe("/app/pipelines/p-1?tag=quente");
  });

  it("the row delivered to the client component excludes the internal `source_metadata` proof", async () => {
    prepareSession();
    maybeSingleMock
      .mockResolvedValueOnce({
        data: {
          id: "l-1",
          title: "Viagem Rio",
          pipeline_id: "p-1",
          source_metadata: { campanha: "ads", [CHAVE_PROVA_NASCIMENTO_META]: { interno: true } },
        },
      })
      .mockResolvedValueOnce({ data: { id: "p-1", name: "Comercial", settings: {} } })
      .mockResolvedValueOnce({ data: null });

    const el = (await LeadPage({ params: Promise.resolve({ id: "l-1" }) })) as unknown as {
      props: { lead: { source_metadata: Record<string, unknown> } };
    };

    // Business data stays; the internal key does not cross into the browser.
    expect(el.props.lead.source_metadata).toEqual({ campanha: "ads" });
    expect(JSON.stringify(el.props)).not.toContain(CHAVE_PROVA_NASCIMENTO_META);
  });

  it("filters by the active ORGANIZATION — another org's deal is not found", async () => {
    prepareSession();
    // RLS sees the user's organizations; this filter separates one from
    // another. Without the active-organization line, the response is `notFound()`.
    maybeSingleMock.mockResolvedValue({ data: null });

    await expect(LeadPage({ params: Promise.resolve({ id: "l-de-outra-org" }) })).rejects.toThrow(
      "NEXT_NOT_FOUND",
    );

    expect(eqMock).toHaveBeenCalledWith("organization_id", "org-1");
    expect(notFoundMock).toHaveBeenCalled();
    expect(redirectMock).not.toHaveBeenCalled();
  });

  it("a deal without a pipeline also returns `notFound()`", async () => {
    prepareSession();
    maybeSingleMock
      .mockResolvedValueOnce({ data: { id: "l-2", title: "Sem funil", pipeline_id: null } })
      // The pipeline query with `id: null` finds no row — the actual case.
      .mockResolvedValueOnce({ data: null });

    await expect(LeadPage({ params: Promise.resolve({ id: "l-2" }) })).rejects.toThrow(
      "NEXT_NOT_FOUND",
    );

    expect(notFoundMock).toHaveBeenCalled();
    expect(redirectMock).not.toHaveBeenCalled();
  });
});
