import { beforeEach, describe, expect, it, vi } from "vitest";
import { NextRequest } from "next/server";

const deps = vi.hoisted(() => ({
  support: vi.fn(),
  authz: vi.fn(),
  writeLimit: vi.fn(),
  admin: vi.fn(),
}));

vi.mock("@/lib/impersonate/support", () => ({ requireSupportWrite: deps.support }));
vi.mock("@/lib/api/auth-dual", () => ({
  resolveAuthDual: deps.authz,
  tetoDeEscritaDoToken: deps.writeLimit,
}));
vi.mock("@/lib/supabase/admin", () => ({ createAdminClient: deps.admin }));
vi.mock("@/lib/audit", () => ({ audit: vi.fn() }));

import { PATCH } from "./route";

const ORG = "11111111-1111-4111-8111-111111111111";
const AGENT_ID = "44444444-4444-4444-8444-444444444444";

const EXISTING = {
  id: AGENT_ID,
  organization_id: ORG,
  name: "Recepção",
  description: null,
  model: "claude-sonnet-5",
  system_prompt: "x",
  is_active: true,
  is_default: false,
  kind: "mcp_agent",
  channel: "whatsapp",
  priority: 0,
  published_version_id: null,
  paused_at: null,
  operation_mode: null,
  operation_revision: 1,
  archived_at: null,
  config: {},
  guardrails: [],
  active_kb_version_id: null,
  created_at: "2026-01-01T00:00:00Z",
  updated_at: "2026-01-01T00:00:00Z",
};

function fakeDatabase(updateError: unknown) {
  const writes: Record<string, unknown>[] = [];
  const from = () => ({
    select: () => ({
      eq: () => ({
        eq: () => ({ maybeSingle: async () => ({ data: EXISTING, error: null }) }),
      }),
    }),
    update: (payload: Record<string, unknown>) => {
      writes.push(payload);
      return {
        eq: () => ({
          eq: () => ({
            select: () => ({
              single: async () => ({ data: updateError ? null : { ...EXISTING, ...payload }, error: updateError }),
            }),
          }),
        }),
      };
    },
  });
  return { from, writes };
}

function request(body: unknown) {
  return new NextRequest(`http://localhost/api/v1/ai/agents/${AGENT_ID}`, {
    method: "PATCH",
    headers: { "content-type": "application/json" },
    body: JSON.stringify(body),
  });
}

const ctx = { params: Promise.resolve({ id: AGENT_ID }) };

beforeEach(() => {
  vi.clearAllMocks();
  deps.support.mockResolvedValue(null);
  deps.writeLimit.mockResolvedValue(null);
  deps.authz.mockResolvedValue({
    ok: true,
    organizationId: ORG,
    idioma: "pt-BR",
    actor: { type: "user", id: "usuario-1" },
    apiTokenId: null,
  });
});

describe("PATCH /api/v1/ai/agents/:id — duplicate name", () => {
  it("renames to a name already in the organization: 409 agent_name_taken", async () => {
    const database = fakeDatabase({
      code: "23505",
      message: 'duplicate key value violates unique constraint "ai_agents_name_unique"',
      details: "Key (organization_id, name)=(org, Recepção) already exists.",
    });
    deps.admin.mockReturnValue(database);

    const res = await PATCH(request({ name: "Recepção" }), ctx);
    expect(res.status).toBe(409);
    expect(await res.json()).toEqual({
      error: { code: "agent_name_taken", message: "An agent with this name already exists." },
    });
  });

  it("23505 from ANOTHER index is not this conflict: 500 internal_error", async () => {
    deps.admin.mockReturnValue(
      fakeDatabase({
        code: "23505",
        message: 'duplicate key value violates unique constraint "ai_agents_org_default_unique"',
        details: "Key (organization_id)=(org) already exists.",
      }),
    );

    const res = await PATCH(request({ name: "Recepção" }), ctx);
    expect(res.status).toBe(500);
    expect((await res.json()).error.code).toBe("internal_error");
  });

  it("accepted change still returns 200", async () => {
    deps.admin.mockReturnValue(fakeDatabase(null));
    const res = await PATCH(request({ name: "Finance" }), ctx);
    expect(res.status).toBe(200);
  });
});
