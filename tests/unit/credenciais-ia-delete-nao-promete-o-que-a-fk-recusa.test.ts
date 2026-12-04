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


interface RecordLocal {
  table: string;
  op: string;
  filtros: Record<string, unknown>;
  limit: number;
}

function fakeAdmin(config: Record<string, Answer>, records: RecordLocal[]): Fake {
  return {
    from(table: string) {
      const record: RecordLocal = { table, op: "select", filtros: {}, limit: 0 };
      records.push(record);
      const respond = () =>
        config[`${table}:${record.op}`] ?? config[table] ?? { data: null, error: null };
      const chain: Record<string, unknown> = {
        select: () => chain,
        eq: (field: string, value: unknown) => {
          record.filtros[field] = value;
          return chain;
        },
        in: (field: string, value: unknown) => {
          record.filtros[field] = value;
          return chain;
        },
        not: (field: string, op: string, value: unknown) => {
          record.filtros[`${field}:not`] = value;
          return chain;
        },
        order: () => chain,
        limit: () => {
          record.limit += 1;
          return chain;
        },
        update: () => {
          record.op = "update";
          return chain;
        },
        insert: () => {
          record.op = "insert";
          return chain;
        },
        delete: () => {
          record.op = "delete";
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
  arquivado?: boolean;
}) {
  return {
    id: over.id ?? "v1",
    credential_id: id,
    version_number: over.version_number ?? 1,
    status: over.status ?? "superseded",
    ai_agents: {
      id: "a1",
      name: over.nome ?? "Support",
      archived_at: over.arquivado ? "2026-01-01T00:00:00Z" : null,
      published_version_id: null,
    },
  };
}

let records: RecordLocal[] = [];

function build(config: Record<string, Answer>) {
  records = [];
  vi.mocked(createAdminClient).mockReturnValue(
    fakeAdmin(config, records) as unknown as ReturnType<typeof createAdminClient>,
  );
}

function invocar() {
  return DELETE(new NextRequest(`http://localhost/api/v1/ai/credentials/${id}`, { method: "DELETE" }), {
    params: Promise.resolve({ id }),
  });
}


function queryOfUse(): RecordLocal {
  const r = records.find((x) => x.table === "ai_agent_versions");
  expect(r).toBeDefined();
  return r as RecordLocal;
}

function deleteEmitted(): boolean {
  return records.some((x) => x.table === "ai_provider_credentials" && x.op === "delete");
}

beforeEach(() => {
  vi.clearAllMocks();
  vi.mocked(requireRole).mockResolvedValue({
    ok: true,
    org: { orgId: org, role: "admin", name: "Org" },
    user: { id: "actor", idioma: "en" },
  } as Awaited<ReturnType<typeof requireRole>>);
});

describe("DELETE pre-check sees the same FK set", () => {
  it("filters only credential_id and organization_id — no status, no published_version_id, no limit", async () => {
    build({
      "ai_provider_credentials:select": { data: cred, error: null },
      "ai_agent_versions:select": {
        data: [version({ status: "superseded", nome: "Triagem" })],
        error: null,
      },
    });

    const response = await invocar();

    const use = queryOfUse();
    expect(use.op).toBe("select");
    expect(Object.keys(use.filtros).sort()).toEqual(["credential_id", "organization_id"]);
    expect(use.filtros.credential_id).toBe(id);
    expect(use.filtros.organization_id).toBe(org);

    expect(use.limit).toBe(0);

    expect(response.status).toBe(409);
  });

  it("any reference: 409 and .delete() IS NOT EMITTED — the API does not promise what FK refuses", async () => {
    build({
      "ai_provider_credentials:select": { data: cred, error: null },
      "ai_agent_versions:select": {
        data: [version({ id: "v3", version_number: 3, status: "superseded", nome: "Triagem" })],
        error: null,
      },


      "ai_provider_credentials:delete": { error: { code: "23503", message: "violates" } },
    });

    const response = await invocar();
    const body = await response.json();

    expect(response.status).toBe(409);
    expect(body.error.code).toBe("credential_in_use");
    expect(deleteEmitted()).toBe(false);
    expect(audit).not.toHaveBeenCalled();
  });

  it("ARCHIVED agent version also crashes — archiving does not delete version and FK does not ask", async () => {
    build({
      "ai_provider_credentials:select": { data: cred, error: null },
      "ai_agent_versions:select": {
        data: [
          version({
            id: "v2",
            version_number: 2,
            status: "superseded",
            nome: "Triagem antiga",
            arquivado: true,
          }),
        ],
        error: null,
      },
    });

    const response = await invocar();
    const body = await response.json();

    expect(response.status).toBe(409);
    expect(body.error.code).toBe("credential_in_use");
    expect(body.error.message).toContain("Triagem antiga v2");
    expect(deleteEmitted()).toBe(false);
  });

  it("without any reference: 200, the line exits (delete filtered by id and org) and audit", async () => {
    build({
      "ai_provider_credentials:select": { data: cred, error: null },
      "ai_agent_versions:select": { data: [], error: null },
      "ai_provider_credentials:delete": { error: null },
    });

    const response = await invocar();
    const body = await response.json();

    expect(response.status).toBe(200);
    expect(body.data).toEqual({ id, deleted: true, jev_desligado: false });
    const ofThe = records.find((x) => x.table === "ai_provider_credentials" && x.op === "delete");
    expect(ofThe).toBeDefined();
    expect((ofThe as RecordLocal).filtros).toMatchObject({ id, organization_id: org });
    expect(audit).toHaveBeenCalledWith(
      expect.objectContaining({ action: "ai.credential_deleted", resourceId: id }),
    );
  });

  it("bank refuses on run (23503): 409 credential_in_use, never 500 and never 'Remove versions'", async () => {
    build({
      "ai_provider_credentials:select": { data: cred, error: null },
      "ai_agent_versions:select": { data: [], error: null },
      "ai_provider_credentials:delete": {
        error: { code: "23503", message: 'violates foreign key constraint "ai_agent_versions_credential_id_fkey"' },
      },
    });

    const response = await invocar();
    const body = await response.json();

    expect(response.status).toBe(409);
    expect(body.error.code).toBe("credential_in_use");
    expect(body.error.message).not.toContain("Remova as versões");

    expect(body.error.message).toContain("Edit credential");
    expect(audit).not.toHaveBeenCalled();
  });
});
