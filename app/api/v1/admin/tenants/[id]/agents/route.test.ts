import { beforeEach, describe, expect, it, vi } from "vitest";
import { NextRequest } from "next/server";

import { requirePlatformAdmin } from "@/lib/auth/requirePlatformAdmin";
import type * as RequirePlatformAdmin from "@/lib/auth/requirePlatformAdmin";
import { audit } from "@/lib/audit";
import { createAdminClient } from "@/lib/supabase/admin";

import { GET } from "./route";

vi.mock("@/lib/auth/requirePlatformAdmin", async (importOriginal) => ({
  ...(await importOriginal<typeof RequirePlatformAdmin>()),
  requirePlatformAdmin: vi.fn(),
}));
vi.mock("@/lib/audit", () => ({ audit: vi.fn(async () => undefined) }));
vi.mock("@/lib/supabase/admin", () => ({ createAdminClient: vi.fn() }));

const USER = "11111111-1111-4111-8111-111111111111";

const ORG = "22222222-2222-4222-8222-222222222222";
const OTHER_ORG = "33333333-3333-4333-8333-333333333333";
const AGENT = "44444444-4444-4444-8444-444444444444";
const OTHER_AGENT = "55555555-5555-4555-8555-555555555555";
const VERSION = "66666666-6666-4666-8666-666666666666";
const OTHER_VERSION = "77777777-7777-4777-8777-777777777777";

type Row = Record<string, unknown>;
type Predicate = (row: Row) => boolean;

function dubleAdmin(tables: Record<string, Row[]>) {
  function query(table: string, predicados: Predicate[] = []) {
    const rows = () => (tables[table] ?? []).filter((l) => predicados.every((p) => p(l)));
    const api: Record<string, unknown> = {
      select: () => query(table, predicados),
      eq: (column: string, value: unknown) =>
        query(table, [...predicados, (l) => l[column] === value]),
      is: (column: string, value: unknown) =>
        query(table, [...predicados, (l) => l[column] === value]),
      in: (column: string, filterValues: unknown[]) =>
        query(table, [...predicados, (l) => filterValues.includes(l[column])]),
      order: () => query(table, predicados),
      maybeSingle: async () => ({ data: rows()[0] ?? null, error: null }),
      then: (resolve: (v: { data: Row[]; error: null }) => unknown) =>
        resolve({ data: rows(), error: null }),
    };
    return api;
  }
  return { from: (table: string) => query(table) };
}

function agent(over: Row = {}): Row {
  return {
    id: AGENT,
    organization_id: ORG,
    name: "Agente de vendas",
    kind: "mcp_agent",
    is_active: true,
    is_default: true,
    priority: 0,
    published_version_id: VERSION,
    archived_at: null,
    ...over,
  };
}

function version(over: Row = {}): Row {
  return {
    id: VERSION,
    organization_id: ORG,
    version_number: 3,
    status: "published",
    provider: "anthropic",
    model: "claude-sonnet-4-6",
    published_at: "2026-09-01T12:00:00.000Z",
    provisioning_origin: "onboarding",
    ...over,
  };
}

function database(
  over: {
    organizations?: Row[];
    ai_agents?: Row[];
    ai_agent_versions?: Row[];
  } = {},
) {
  return dubleAdmin({
    organizations: over.organizations ?? [{ id: ORG }],
    ai_agents: over.ai_agents ?? [agent()],
    ai_agent_versions: over.ai_agent_versions ?? [version()],
  });
}

/** Single route entry point: the URL and `params` must match what the route reads. */
function callRoute(id: string) {
  return GET(new NextRequest(`http://localhost/api/v1/admin/tenants/${id}/agents`), {
    params: Promise.resolve({ id }),
  });
}

beforeEach(() => {
  vi.mocked(requirePlatformAdmin).mockReset();
  vi.mocked(requirePlatformAdmin).mockResolvedValue({ user: { id: USER } } as never);
  vi.mocked(audit).mockClear();
  vi.mocked(createAdminClient).mockReset();
  vi.mocked(createAdminClient).mockReturnValue(database() as never);
});

describe("GET /api/v1/admin/tenants/[id]/agents", () => {
  it("rejects users who are not platform admins", async () => {
    vi.mocked(requirePlatformAdmin).mockRejectedValue(new Error("nope"));

    const res = await callRoute(ORG);

    expect(res.status).toBe(403);
    await expect(res.json()).resolves.toMatchObject({ error: { code: "forbidden" } });
    expect(vi.mocked(createAdminClient)).not.toHaveBeenCalled();
  });

  it("rejects non-UUID IDs without querying the database", async () => {
    const res = await callRoute("nao-e-uuid");

    expect(res.status).toBe(400);
    await expect(res.json()).resolves.toMatchObject({ error: { code: "validation_error" } });
    expect(vi.mocked(createAdminClient)).not.toHaveBeenCalled();
  });

  it("returns 404 for a nonexistent organization, not an empty list", async () => {
    vi.mocked(createAdminClient).mockReturnValue(database({ organizations: [] }) as never);

    const res = await callRoute(ORG);

    expect(res.status).toBe(404);
    await expect(res.json()).resolves.toMatchObject({ error: { code: "not_found" } });
  });

  it("returns the agent along with the version the engine runs", async () => {
    const res = await callRoute(ORG);
    const responseBody = await res.json();

    expect(res.status).toBe(200);
    expect(responseBody.data.organization_id).toBe(ORG);
    expect(responseBody.data.agents).toHaveLength(1);
    expect(responseBody.data.agents[0]).toMatchObject({
      id: AGENT,
      name: "Agente de vendas",
      kind: "mcp_agent",
      is_active: true,
      published_version_id: VERSION,
      published_version: {
        version_number: 3,
        provider: "anthropic",
        model: "claude-sonnet-4-6",
        status: "published",
      },
    });
  });

  it("returns null, not an error, for an agent without a published version", async () => {
    vi.mocked(createAdminClient).mockReturnValue(
      database({ ai_agents: [agent({ published_version_id: null })] }) as never,
    );

    const res = await callRoute(ORG);
    const responseBody = await res.json();

    expect(res.status).toBe(200);
    expect(responseBody.data.agents[0].published_version_id).toBeNull();
    expect(responseBody.data.agents[0].published_version).toBeNull();
  });

  it("does not return agents from another organization", async () => {
    vi.mocked(createAdminClient).mockReturnValue(
      database({
        ai_agents: [
          agent(),
          agent({ id: OTHER_AGENT, organization_id: OTHER_ORG, name: "Do vizinho" }),
        ],
      }) as never,
    );

    const res = await callRoute(ORG);
    const responseBody = await res.json();

    expect(responseBody.data.agents).toHaveLength(1);
    expect(responseBody.data.agents.map((a: { name: string }) => a.name)).toEqual(["Agente de vendas"]);
  });

  it("does not return a version from another organization even when referenced by ID", async () => {
    vi.mocked(createAdminClient).mockReturnValue(
      database({
        ai_agents: [agent({ published_version_id: OTHER_VERSION })],
        ai_agent_versions: [version({ id: OTHER_VERSION, organization_id: OTHER_ORG })],
      }) as never,
    );

    const res = await callRoute(ORG);
    const responseBody = await res.json();

    expect(responseBody.data.agents[0].published_version_id).toBe(OTHER_VERSION);
    expect(responseBody.data.agents[0].published_version).toBeNull();
  });

  it("omits archived agents because they serve no one", async () => {
    vi.mocked(createAdminClient).mockReturnValue(
      database({ ai_agents: [agent({ archived_at: "2026-08-01T00:00:00.000Z" })] }) as never,
    );

    const res = await callRoute(ORG);
    const responseBody = await res.json();

    expect(responseBody.data.agents).toEqual([]);
  });

  it("audits the read with the actual actor and the organization visited", async () => {
    await callRoute(ORG);

    expect(vi.mocked(audit)).toHaveBeenCalledWith(
      expect.objectContaining({
        action: "platform_admin.tenant_agents_viewed",
        actorUserId: USER,
        actingAsPlatformAdmin: true,
        bypassedRls: true,
        organizationId: ORG,
        resourceType: "organization",
        resourceId: ORG,
      }),
    );
  });

  it("does not audit the read when the guard rejects it", async () => {
    vi.mocked(requirePlatformAdmin).mockRejectedValue(new Error("nope"));

    await callRoute(ORG);

    expect(vi.mocked(audit)).not.toHaveBeenCalled();
  });
});
