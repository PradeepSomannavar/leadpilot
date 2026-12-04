import { beforeEach, describe, expect, it, vi } from "vitest";
import { NextRequest } from "next/server";

import { DELETE } from "@/app/api/v1/ai/credentials/[id]/route";
import { requireRole } from "@/lib/auth/require-role";
import { createAdminClient } from "@/lib/supabase/admin";
import { audit } from "@/lib/audit";

vi.mock("@/lib/auth/require-role", () => ({ requireRole: vi.fn() }));
vi.mock("@/lib/supabase/admin", () => ({ createAdminClient: vi.fn() }));
vi.mock("@/lib/impersonate/support", () => ({ requireSupportWrite: vi.fn(async () => null) }));
vi.mock("@/lib/audit", () => ({ audit: vi.fn() }));

const org = "11111111-1111-4111-8111-111111111111";
const id = "22222222-2222-4222-8222-222222222222";

type Answer = { data?: unknown; error?: unknown };
type Fake = { from: (table: string) => unknown };


function fakeAdmin(config: Record<string, Answer>): Fake {
  return {
    from(table: string) {
      let op = "select";
      const respond = () => config[`${table}:${op}`] ?? config[table] ?? { data: null, error: null };
      const chain: Record<string, unknown> = {
        select: () => chain,
        eq: () => chain,
        in: () => chain,
        order: () => chain,
        limit: () => chain,
        update: () => {
          op = "update";
          return chain;
        },
        insert: () => {
          op = "insert";
          return chain;
        },
        delete: () => {
          op = "delete";
          return chain;
        },
        maybeSingle: async () => respond(),
        single: async () => respond(),
        then: (resolve: (v: unknown) => unknown) => Promise.resolve(respond()).then(resolve),
      };
      return chain;
    },
  };
}

const cred = {
  id,
  organization_id: org,
  provider: "anthropic",
  label: "Production",
  api_key_last4: "abcd",
};

function version(over: {
  id?: string;
  status?: string;
  version_number?: number;
  nome?: string;
}) {
  return {
    id: over.id ?? "v1",
    credential_id: id,
    version_number: over.version_number ?? 1,
    status: over.status ?? "draft",
    ai_agents: { id: "a1", name: over.nome ?? "Support", archived_at: null, published_version_id: null },
  };
}

function invocar() {
  return DELETE(new NextRequest(`http://localhost/api/v1/ai/credentials/${id}`, { method: "DELETE" }), {
    params: Promise.resolve({ id }),
  });
}

beforeEach(() => {
  vi.clearAllMocks();
  vi.mocked(requireRole).mockResolvedValue({
    ok: true,
    org: { orgId: org, role: "admin", name: "Org" },
    user: { id: "actor", idioma: "en" },
  } as Awaited<ReturnType<typeof requireRole>>);
});

describe("DELETE /api/v1/ai/credentials/:id instrui a repontar", () => {
  it("draft is enough to refuse, and the sentence says the agent and the version", async () => {
    vi.mocked(createAdminClient).mockReturnValue(
      fakeAdmin({
        "ai_provider_credentials:select": { data: cred, error: null },
        "ai_agent_versions:select": {
          data: [version({ id: "v4", version_number: 4, status: "draft", nome: "Triagem" })],
          error: null,
        },
      }) as unknown as ReturnType<typeof createAdminClient>,
    );

    const response = await invocar();
    const body = await response.json();

    expect(response.status).toBe(409);
    expect(body.error.code).toBe("credential_in_use");

    expect(body.error.message).toContain("1 agent version");
    expect(body.error.message).toContain("Triagem v4");
    expect(body.error.message).toContain("Point that version to another key");

    expect(body.error.message).toContain("deleting the version would destroy the agent and its history");
    expect(body.error.message).not.toContain("Remova as versões");

    expect(body.error.details).toMatchObject({
      count: 1,
      versions: [{ agent_name: "Triagem", version_number: 4, status: "draft" }],
    });
    expect(audit).not.toHaveBeenCalled();
  });

  it("counts all versions and lists each agent (draft + superseded)", async () => {
    vi.mocked(createAdminClient).mockReturnValue(
      fakeAdmin({
        "ai_provider_credentials:select": { data: cred, error: null },
        "ai_agent_versions:select": {
          data: [
            version({ id: "v3", version_number: 3, status: "superseded", nome: "Triagem" }),
            version({ id: "v2", version_number: 2, status: "draft", nome: "Support" }),
          ],
          error: null,
        },
      }) as unknown as ReturnType<typeof createAdminClient>,
    );

    const response = await invocar();
    const body = await response.json();

    expect(response.status).toBe(409);
    expect(body.error.message).toContain("2 agent versions");
    expect(body.error.message).toContain("Triagem v3");
    expect(body.error.message).toContain("Support v2");
    expect(body.error.details.count).toBe(2);
  });

  it("without pointing version, actually deletes and audits", async () => {
    vi.mocked(createAdminClient).mockReturnValue(
      fakeAdmin({
        "ai_provider_credentials:select": { data: cred, error: null },
        "ai_agent_versions:select": { data: [], error: null },
        "ai_provider_credentials:delete": { error: null },
      }) as unknown as ReturnType<typeof createAdminClient>,
    );

    const response = await invocar();
    const body = await response.json();

    expect(response.status).toBe(200);

    expect(body.data).toEqual({ id, deleted: true, jev_desligado: false });
    expect(audit).toHaveBeenCalledWith(
      expect.objectContaining({ action: "ai.credential_deleted", resourceId: id }),
    );
  });

  it("credential from another organization responds 404 and does not attempt to delete", async () => {
    vi.mocked(createAdminClient).mockReturnValue(
      fakeAdmin({
        "ai_provider_credentials:select": {
          data: { ...cred, organization_id: "outra-org" },
          error: null,
        },
      }) as unknown as ReturnType<typeof createAdminClient>,
    );

    const response = await invocar();
    expect(response.status).toBe(404);
  });
});
