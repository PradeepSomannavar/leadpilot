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

/** The query's `.eq().eq().maybeSingle()` — the same object throughout the chain. */
const query = {
  eq: eqMock,
  maybeSingle: maybeSingleMock,
};

afterEach(() => vi.clearAllMocks());

function prepareSession() {
  requireAuthMock.mockResolvedValue({ id: "u-1" });
  resolveActiveOrgMock.mockResolvedValue({ orgId: "org-1", role: "admin" });
  eqMock.mockReturnValue(query);
  // In Next, `notFound()` THROWS — execution stops there. A silent mock
  // would let the page continue to `redirect()`, making the test measure the mock.
  notFoundMock.mockImplementation(() => {
    throw new Error("NEXT_NOT_FOUND");
  });
}

describe("#3062 — the stable deal route", () => {
  it("redirects to the pipeline board WITH the deal in `?lead=`", async () => {
    prepareSession();
    maybeSingleMock.mockResolvedValue({ data: { id: "l-1", pipeline_id: "p-1" } });

    await LeadPage({ params: Promise.resolve({ id: "l-1" }) });

    expect(redirectMock).toHaveBeenCalledWith("/app/pipelines/p-1?lead=l-1");
    expect(notFoundMock).not.toHaveBeenCalled();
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
    maybeSingleMock.mockResolvedValue({ data: { id: "l-2", pipeline_id: null } });

    await expect(LeadPage({ params: Promise.resolve({ id: "l-2" }) })).rejects.toThrow(
      "NEXT_NOT_FOUND",
    );

    expect(notFoundMock).toHaveBeenCalled();
    expect(redirectMock).not.toHaveBeenCalled();
  });
});
