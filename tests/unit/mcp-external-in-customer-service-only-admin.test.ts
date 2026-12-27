import { beforeEach, describe, expect, it, vi } from "vitest";
import { NextRequest } from "next/server";

import { agentPatchSchema, AGENT_CONFIG_DEFAULTS } from "@/lib/ai/guardrails-schema";
import { fail } from "@/lib/api/wrappers";
import { requireRole } from "@/lib/auth/require-role";
import { createAdminClient } from "@/lib/supabase/admin";

vi.mock("@/lib/auth/require-role", () => ({ requireRole: vi.fn() }));
vi.mock("@/lib/supabase/server", () => ({ createClient: vi.fn() }));
vi.mock("@/lib/supabase/admin", () => ({ createAdminClient: vi.fn() }));
vi.mock("@/lib/audit", () => ({ audit: vi.fn(async () => undefined) }));
vi.mock("@/lib/impersonate/support", async (importOriginal) => ({
  ...(await importOriginal<typeof import("@/lib/impersonate/support")>()),
  requireSupportWrite: vi.fn(async () => null),
}));

const ORG = "44444444-4444-4444-8444-444444444444";
const AGENT = "66666666-6666-4666-8666-666666666666";
const RANK = { viewer: 1, agent: 2, manager: 3, admin: 4 } as const;
type Role = keyof typeof RANK;

let recorded: Record<string, unknown> | null;

const row = {
  id: AGENT,
  organization_id: ORG,
  name: "Agent",
  description: null,
  model: "anthropic/claude-sonnet-4-6",
  system_prompt: "Você é a atendente da loja. Responda com clareza.",
  is_active: true,
  is_default: true,
  kind: "mcp_agent",
  priority: 0,
  published_version_id: null,
  archived_at: null,
  config: { rag_top_k: 7 },
  guardrails: [],
  active_kb_version_id: null,
  created_at: "2026-10-01T10:00:00Z",
  updated_at: "2026-10-01T10:00:00Z",
};

function admin() {
  const q = (op: "select" | "update", patch?: Record<string, unknown>) => {
    const enc = {
      select: () => enc,
      eq: () => enc,
      is: () => enc,
      maybeSingle: async () => ({ data: row, error: null }),
      single: async () => {
        if (op === "update") recorded = patch ?? {};
        return { data: { ...row, ...patch }, error: null };
      },
    };
    return enc;
  };
  return {
    from: () => ({
      select: () => q("select"),
      update: (patch: Record<string, unknown>) => q("update", patch),
    }),
  };
}

async function callHow(role: Role) {
  vi.mocked(requireRole).mockImplementation(async (minimum) =>
    RANK[role] >= RANK[minimum as Role]
      ? ({
          ok: true,
          user: { id: "11111111-1111-4111-8111-111111111111" },
          org: { orgId: ORG, name: "Org", role: role },
        } as never)
      : ({ ok: false, response: fail("forbidden", "Papel insuficiente.", 403) } as never),
  );
  vi.mocked(createAdminClient).mockReturnValue(admin() as never);
  const { PATCH } = await import("@/app/api/v1/ai/agents/[id]/route");
  const req = new NextRequest(`http://localhost/api/v1/ai/agents/${AGENT}`, {
    method: "PATCH",
    body: JSON.stringify({ config: { mcp_externo_no_atendimento: true } }),
    headers: { "content-type": "application/json" },
  });
  const response = await PATCH(req, { params: Promise.resolve({ id: AGENT }) } as never);
  return response.status;
}

beforeEach(() => {
  vi.clearAllMocks();
  recorded = null;
});

describe("external server option in the service — only admin calls (#2147)", () => {
  it("factory switched off", () => {
    expect(AGENT_CONFIG_DEFAULTS.mcp_externo_no_atendimento).toBe(false);

    expect(agentPatchSchema.parse({ config: { rag_top_k: 3 } }).config).toEqual({ rag_top_k: 3 });
  });

  it.each(["manager", "agent", "viewer"] as const)("%s receives 403 and nothing is written", async (role) => {
    expect(await callHow(role)).toBe(403);
    expect(recorded).toBeNull();
  });

  it("admin calls, and the rest of the config goes through intact", async () => {
    expect(await callHow("admin")).toBe(200);
    expect(recorded?.config).toMatchObject({ mcp_externo_no_atendimento: true, rag_top_k: 7 });
  });
});
