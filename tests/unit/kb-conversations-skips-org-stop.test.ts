import { beforeEach, describe, expect, it, vi } from "vitest";

const mocks = vi.hoisted(() => ({
  ingest: vi.fn(),
  erro: null as { message: string } | null,
  agentes: [] as Array<{
    id: string;
    organization_id: string;
    organizations?: { status?: string | null } | Array<{ status?: string | null }> | null;
  }>,
}));

vi.mock("@/lib/auth/cron-auth", () => ({ authorizeCron: () => true }));
vi.mock("@/lib/audit", () => ({ audit: vi.fn(async () => {}) }));
vi.mock("@/lib/ai/rag/ingest/conversations", () => ({ ingestConversationsBatch: mocks.ingest }));
vi.mock("@/lib/supabase/admin", () => ({
  createAdminClient: () => ({
    from: () => ({
      select: () => {
        // `eq` chain (is_active + organizations.status) that resolves the test list.
        const c: Record<string, unknown> = {
          eq: () => c,
          then: (r: (v: unknown) => unknown) =>
            Promise.resolve(mocks.erro ? { data: null, error: mocks.erro } : { data: mocks.agentes, error: null }).then(r),
        };
        return c;
      },
    }),
  }),
}));

import { GET } from "@/app/api/v1/cron/kb-conversations-batch/route";

const order = () => new Request("http://localhost/api/v1/cron/kb-conversations-batch") as never;

beforeEach(() => {
  mocks.ingest.mockReset();
  mocks.erro = null;
  mocks.agentes = [
    { id: "agente-parada", organization_id: "org-parada", organizations: { status: "suspended" } },
    { id: "agente-ativa", organization_id: "org-ativa", organizations: { status: "active" } },
  ];
  mocks.ingest.mockResolvedValue({ processed: 1, flaggedReview: 0, skipped: 0 });
});

describe("kb-conversations-batch × stopped organization", () => {
  it("does not ingest the stopped org (built-in status + ehOperante); the operator follows", async () => {
    const response = await GET(order());
    expect(response.status).toBe(200);
    expect(mocks.ingest).toHaveBeenCalledTimes(1);
    expect(mocks.ingest).toHaveBeenCalledWith(expect.objectContaining({ organizationId: "org-ativa" }));
  });

  it("org without built-in status is not ingested (closed failure: no status = not operational)", async () => {
    mocks.agentes = [{ id: "agente-sem-status", organization_id: "org-x", organizations: null }];
    const response = await GET(order());
    expect(response.status).toBe(200);
    expect(mocks.ingest).not.toHaveBeenCalled();
  });

  it("error in reading agents → 500 and nothing is ingested (closed failure)", async () => {
    mocks.erro = { message: "connection reset" };
    const response = await GET(order());
    expect(response.status).toBe(500);
    expect(mocks.ingest).not.toHaveBeenCalled();
  });
});