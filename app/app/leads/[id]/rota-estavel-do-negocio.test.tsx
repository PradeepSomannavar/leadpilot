// app/app/leads/[id]/rota-estavel-do-negocio.test.tsx
import { afterEach, describe, expect, it, vi } from "vitest";

const { requireAuthMock, resolveActiveOrgMock, notFoundMock, redirectMock, eqMock, maybeSingleMock } =
  vi.hoisted(() => ({
    requireAuthMock: vi.fn(),
    resolveActiveOrgMock: vi.fn(),
    notFoundMock: vi.fn(),
    redirectMock: vi.fn(),
    eqMock: vi.fn(),
    maybeSingleMock: vi.fn(),
  }));

vi.mock("next/navigation", () => ({
  notFound: notFoundMock,
  redirect: redirectMock,
}));

vi.mock("@/lib/auth/server", () => ({
  requireAuth: requireAuthMock,
  resolveActiveOrg: resolveActiveOrgMock,
}));

vi.mock("@/lib/supabase/server", () => ({
  createClient: async () => ({
    from: () => ({ select: () => ({ eq: eqMock }) }),
  }),
}));

import LeadPage from "./page";

/** O `.eq().eq().maybeSingle()` da consulta — o mesmo objeto em toda a corrente. */
const consulta = {
  eq: eqMock,
  maybeSingle: maybeSingleMock,
};

afterEach(() => vi.clearAllMocks());

function prepararSessao() {
  requireAuthMock.mockResolvedValue({ id: "u-1" });
  resolveActiveOrgMock.mockResolvedValue({ orgId: "org-1", role: "admin" });
  eqMock.mockReturnValue(consulta);
  // No Next, `notFound()` LANÇA — a execução para ali. Um mock silencioso
  // deixaria a página seguir para o `redirect()` e o teste mediria o mock.
  notFoundMock.mockImplementation(() => {
    throw new Error("NEXT_NOT_FOUND");
  });
}

describe("#3062 — the stable deal route", () => {
  it("redirects to the pipeline board WITH the deal in `?lead=`", async () => {
    prepararSessao();
    maybeSingleMock.mockResolvedValue({ data: { id: "l-1", pipeline_id: "p-1" } });

    await LeadPage({ params: Promise.resolve({ id: "l-1" }) });

    expect(redirectMock).toHaveBeenCalledWith("/app/pipelines/p-1?lead=l-1");
    expect(notFoundMock).not.toHaveBeenCalled();
  });

  it("filters by the active ORGANIZATION — another org's deal is not found", async () => {
    prepararSessao();
    // A RLS enxerga as organizações do usuário; é este filtro que separa uma da
    // outra. Sem a linha da organização ativa, a resposta é `notFound()`.
    maybeSingleMock.mockResolvedValue({ data: null });

    await expect(LeadPage({ params: Promise.resolve({ id: "l-de-outra-org" }) })).rejects.toThrow(
      "NEXT_NOT_FOUND",
    );

    expect(eqMock).toHaveBeenCalledWith("organization_id", "org-1");
    expect(notFoundMock).toHaveBeenCalled();
    expect(redirectMock).not.toHaveBeenCalled();
  });

  it("a deal without a pipeline also returns `notFound()`", async () => {
    prepararSessao();
    maybeSingleMock.mockResolvedValue({ data: { id: "l-2", pipeline_id: null } });

    await expect(LeadPage({ params: Promise.resolve({ id: "l-2" }) })).rejects.toThrow(
      "NEXT_NOT_FOUND",
    );

    expect(notFoundMock).toHaveBeenCalled();
    expect(redirectMock).not.toHaveBeenCalled();
  });
});
