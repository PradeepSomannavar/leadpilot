import { beforeEach, describe, expect, it, vi } from "vitest";
import { NextRequest } from "next/server";

import { agentPatchSchema } from "@/lib/ai/guardrails-schema";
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

const ORG = "22222222-2222-4222-8222-222222222222";
const AGENT = "55555555-5555-4555-8555-555555555555";

let recorded: Record<string, unknown> | null;

function agent(config: Record<string, unknown>) {
  return {
    id: AGENT,
    organization_id: ORG,
    name: "Tobias",
    description: null,
    model: "anthropic/claude-sonnet-4-6",
    system_prompt: "Você é o Tobias, atendente da loja.",
    is_active: true,
    is_default: true,
    kind: "rag_bot",
    priority: 0,
    published_version_id: null,
    archived_at: null,
    config,
    guardrails: [],
    active_kb_version_id: null,
    created_at: "2026-08-01T10:00:00Z",
    updated_at: "2026-08-01T10:00:00Z",
  };
}

function admin(row: Record<string, unknown>) {
  const q = (op: "select" | "update", patch?: Record<string, unknown>) => {
    const enc = {
      select: () => enc,
      eq: () => enc,
      is: () => enc,
      maybeSingle: async () => ({ data: row, error: null }),
      single: async () => {
        if (op === "update") {
          recorded = patch ?? {};
          return { data: { ...row, ...patch }, error: null };
        }
        return { data: row, error: null };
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

async function patch(body: Record<string, unknown>, row: Record<string, unknown>) {
  vi.mocked(requireRole).mockResolvedValue({
    ok: true,
    user: { id: "11111111-1111-4111-8111-111111111111" },
    org: { orgId: ORG, name: "Org", role: "admin" as const },
  } as never);
  vi.mocked(createAdminClient).mockReturnValue(admin(row) as never);
  const { PATCH } = await import("@/app/api/v1/ai/agents/[id]/route");
  const req = new NextRequest(`http://localhost/api/v1/ai/agents/${AGENT}`, {
    method: "PATCH",
    body: JSON.stringify(body),
    headers: { "content-type": "application/json" },
  });
  const response = await PATCH(req, { params: Promise.resolve({ id: AGENT }) } as never);
  return response.status;
}

beforeEach(() => {
  vi.clearAllMocks();
  recorded = null;
});

describe("PATCH /api/v1/ai/agents/:id — partial config does not rewrite what did not come", () => {
  it("Turning on cell phone controls keeps the temperature and RAG adjusted", async () => {
    const status = await patch(
      { config: { aceita_comandos_celular: true } },
      agent({ rag_top_k: 8, rag_similarity_threshold: 0.3, temperature: 0.9 }),
    );
    expect(status).toBe(200);
    expect(recorded?.config).toMatchObject({
      aceita_comandos_celular: true,
      rag_top_k: 8,
      rag_similarity_threshold: 0.3,
      temperature: 0.9,
    });
  });

  it("adjusting RAG does not turn off cell phone controls", async () => {
    const status = await patch(
      { config: { rag_top_k: 10 } },
      agent({ aceita_comandos_celular: true }),
    );
    expect(status).toBe(200);
    expect(recorded?.config).toMatchObject({ rag_top_k: 10, aceita_comandos_celular: true });
  });

  it("the PATCH schema does not create a key: empty config comes out empty", () => {


    expect(agentPatchSchema.parse({ config: {} }).config).toEqual({});
  });
});
