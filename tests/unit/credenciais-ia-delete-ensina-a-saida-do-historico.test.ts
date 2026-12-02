import { beforeEach, describe, expect, it, vi } from "vitest";
import { NextRequest } from "next/server";

import { DELETE } from "@/app/api/v1/ai/credentials/[id]/route";
import { versoesCongeladas, type VersaoQueBloqueia } from "@/lib/ai/credenciais/uso";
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

function version(over: { id?: string; status?: string; version_number?: number; nome?: string }) {
  return {
    id: over.id ?? "v1",
    credential_id: id,
    version_number: over.version_number ?? 1,
    status: over.status ?? "draft",
    ai_agents: {
      id: "a1",
      name: over.nome ?? "Support",
      archived_at: null,
      published_version_id: null,
    },
  };
}

function invocar() {
  return DELETE(
    new NextRequest(`http://localhost/api/v1/ai/credentials/${id}`, { method: "DELETE" }),
    { params: Promise.resolve({ id }) },
  );
}

function withVersions(versions: unknown[]) {
  vi.mocked(createAdminClient).mockReturnValue(
    fakeAdmin({
      "ai_provider_credentials:select": { data: cred, error: null },
      "ai_agent_versions:select": { data: versions, error: null },
    }) as unknown as ReturnType<typeof createAdminClient>,
  );
}

beforeEach(() => {
  vi.clearAllMocks();
  vi.mocked(requireRole).mockResolvedValue({
    ok: true,
    org: { orgId: org, role: "admin", name: "Org" },
    user: { id: "actor", idioma: "en" },
  } as Awaited<ReturnType<typeof requireRole>>);
});

describe("versoesCongeladas", () => {
  const row = (status: string | null): VersaoQueBloqueia => ({
    versionId: "v",
    versionNumber: 1,
    status,
    agentName: "A",
  });

  it("only a draft can be responded to; the rest is frozen", () => {
    const congeladas = versoesCongeladas([
      row("draft"),
      row("published"),
      row("superseded"),
      row("archived"),
      row(null),
    ]);
    expect(congeladas.map((v) => v.status)).toEqual(["published", "superseded", "archived", null]);
  });

  it("unknown status counts as frozen (if in doubt, does not teach the impossible)", () => {
    expect(versoesCongeladas([row("publicando")]).length).toBe(1);
  });
});

describe("DELETE /api/v1/ai/credentials/:id teaches history output", () => {
  it("credential used only by superseded version does not send a reply (it is impossible): send it to edit", async () => {
    withVersions([version({ id: "v3", version_number: 3, status: "superseded", nome: "Triagem" })]);

    const response = await invocar();
    const body = await response.json();

    expect(response.status).toBe(409);
    expect(body.error.code).toBe("credential_in_use");

    expect(body.error.message).toContain("1 agent version");
    expect(body.error.message).toContain("Triagem v3");
    expect(body.error.message).toContain("It's already out of draft");

    expect(body.error.message).toContain("Edit credential");
    expect(body.error.message).toContain("can't be deleted while that history exists");

    expect(body.error.message).not.toContain("Point that version to another key");
    expect(body.error.message).not.toContain("Point those versions to another key");
    expect(body.error.details).toMatchObject({
      count: 1,
      immutable_count: 1,
      versions: [{ agent_name: "Triagem", version_number: 3, status: "superseded" }],
    });
    expect(audit).not.toHaveBeenCalled();
  });

  it("published is also frozen — it's not just superseded", async () => {
    withVersions([version({ id: "v2", version_number: 2, status: "published", nome: "Support" })]);

    const body = await (await invocar()).json();

    expect(body.error.message).toContain("Edit credential");
    expect(body.error.message).not.toContain("Point that version to another key");
    expect(body.error.details.immutable_count).toBe(1);
  });

  it("draft next to frozen: warns that resuming the draft does not unlock it", async () => {
    withVersions([
      version({ id: "v3", version_number: 3, status: "superseded", nome: "Triagem" }),
      version({ id: "v2", version_number: 2, status: "draft", nome: "Support" }),
    ]);

    const body = await (await invocar()).json();

    expect(body.error.message).toContain("2 agent versions");
    expect(body.error.message).toContain("Triagem v3");
    expect(body.error.message).toContain("Support v2");
    expect(body.error.message).toContain("Repointing the draft version doesn't unlock the deletion");
    expect(body.error.message).toContain("Edit credential");
    expect(body.error.message).not.toContain("Point those versions to another key");
    expect(body.error.details).toMatchObject({ count: 2, immutable_count: 1 });
  });

  it("only a draft continues to teach how to repoint — there it is really possible", async () => {
    withVersions([version({ id: "v4", version_number: 4, status: "draft", nome: "Triagem" })]);

    const body = await (await invocar()).json();

    expect(body.error.message).toContain("Point that version to another key");
    expect(body.error.message).not.toContain("Edit credential");
    expect(body.error.details.immutable_count).toBe(0);
  });
});
