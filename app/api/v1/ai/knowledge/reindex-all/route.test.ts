import { beforeEach, describe, expect, it, vi } from "vitest";

import { audit } from "@/lib/audit";
import { requireRole } from "@/lib/auth/require-role";
import { requireSupportWrite } from "@/lib/impersonate/support";
import { createAdminClient } from "@/lib/supabase/admin";
import { createClient } from "@/lib/supabase/server";

vi.mock("@/lib/auth/require-role", () => ({ requireRole: vi.fn() }));
vi.mock("@/lib/impersonate/support", () => ({ requireSupportWrite: vi.fn() }));
vi.mock("@/lib/supabase/server", () => ({ createClient: vi.fn() }));
vi.mock("@/lib/supabase/admin", () => ({ createAdminClient: vi.fn() }));
vi.mock("@/lib/audit", () => ({ audit: vi.fn(async () => undefined) }));

const ORG_ID = "22222222-2222-4222-8222-222222222222";
const USER_ID = "11111111-1111-4111-8111-111111111111";

let sources: Array<Record<string, unknown>>;
let readFilters: Array<[string, unknown]>;
let emitted: Array<Record<string, unknown>>;

beforeEach(() => {
  vi.clearAllMocks();
  readFilters = [];
  emitted = [];
  sources = [
    { id: "ks-pronta", agent_id: null, source_type: "faq", last_index_status: "success" },
    { id: "ks-falhou", agent_id: null, source_type: "documento", last_index_status: "failed" },
  ];

  vi.mocked(requireSupportWrite).mockResolvedValue(null as never);
  vi.mocked(requireRole).mockResolvedValue({
    ok: true,
    user: { id: USER_ID, idioma: "pt-BR" },
    org: { orgId: ORG_ID, role: "manager" },
  } as never);

  const read = {
    select: () => read,
    eq: (col: string, v: unknown) => {
      readFilters.push([col, v]);
      return read;
    },
    neq: () => Promise.resolve({ data: sources, error: null }),
  };
  vi.mocked(createClient).mockResolvedValue({ from: () => read } as never);

  const write = { eq: () => write, neq: () => Promise.resolve({ error: null }) };
  vi.mocked(createAdminClient).mockReturnValue({
    from: () => ({ update: () => write }),
    rpc: (_fn: string, args: Record<string, unknown>) => {
      emitted.push(args);
      return Promise.resolve({ error: null });
    },
  } as never);
});

describe("POST /api/v1/ai/knowledge/reindex-all", () => {
  it("requires manager and reads only the session's organization", async () => {
    const { POST } = await import("./route");
    await POST();
    expect(requireRole).toHaveBeenCalledWith("manager", expect.objectContaining({ resource: "ai_knowledge" }));
    expect(readFilters).toContainEqual(["organization_id", ORG_ID]);
  });

  it("insufficient role: returns the refusal and emits nothing", async () => {
    vi.mocked(requireRole).mockResolvedValueOnce({
      ok: false,
      response: new Response(null, { status: 403 }),
    } as never);
    const { POST } = await import("./route");
    const res = await POST();
    expect(res.status).toBe(403);
    expect(emitted).toHaveLength(0);
    expect(audit).not.toHaveBeenCalled();
  });

  it("what isn't ready goes first, and the mutation is audited with the counts", async () => {
    const { POST } = await import("./route");
    const res = await POST();
    expect(res.status).toBe(200);
    expect(emitted.map((e) => e["p_entity_id"])).toEqual(["ks-falhou", "ks-pronta"]);
    expect(emitted.every((e) => e["p_organization_id"] === ORG_ID)).toBe(true);
    expect(audit).toHaveBeenCalledWith(
      expect.objectContaining({
        action: "ai.knowledge_reindex_all",
        actorUserId: USER_ID,
        organizationId: ORG_ID,
        metadata: { total: 2, prioridade1: 1, prioridade2: 1, emitidos: 2 },
      }),
    );
  });

  it("no material: nothing changed, and there's no audit", async () => {
    sources = [];
    const { POST } = await import("./route");
    const res = await POST();
    const body = (await res.json()) as { data: { total: number } };
    expect(body.data.total).toBe(0);
    expect(audit).not.toHaveBeenCalled();
  });
});
