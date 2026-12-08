import { beforeEach, describe, expect, it, vi } from "vitest";

const mocks = vi.hoisted(() => ({
  role: vi.fn(),
  list: vi.fn(),
  guide: vi.fn(),
  configure: vi.fn(),
  receipt: vi.fn(),
}));
vi.mock("@/lib/auth/require-role", () => ({ requireRole: mocks.role }));
vi.mock("@/lib/auth/server", () => ({
  loadAuthUser: vi.fn(),
  isMfaOutstanding: vi.fn(),
  sessionAal: vi.fn(),
}));
vi.mock("@/lib/impersonate/support", () => ({ requireSupportWrite: async () => null }));
vi.mock("@/lib/logger", () => ({ logger: { error: vi.fn() } }));
vi.mock("@/lib/supabase/server", () => ({ createClient: vi.fn() }));
vi.mock("@/lib/extensions/service", () => ({
  listExtensions: mocks.list,
  loadExtensionGuide: mocks.guide,
  configureExtension: mocks.configure,
  readExtensionOperation: mocks.receipt,
  canManageInstallation: async () => false,
}));

import { GET as list } from "@/app/api/v1/extensions/route";
import { GET as guide } from "@/app/api/v1/extensions/[id]/route";
import { PUT as configure } from "@/app/api/v1/extensions/[id]/configuration/route";
import { POST as open } from "@/app/api/v1/extensions/[id]/open/route";
import { GET as receipt } from "@/app/api/v1/extensions/operations/[id]/route";

const ORGANIZATION_A = "a0000000-0000-4000-8000-000000000001";
const ORGANIZATION_B = "b0000000-0000-4000-8000-000000000002";
const ACTOR = "c0000000-0000-4000-8000-000000000003";
const INSTALLATION = "d0000000-0000-4000-8000-000000000004";
const OPERATION = "e0000000-0000-4000-8000-000000000005";
const configuration = {
  expected_revision: 0,
  enabled: true,
  configuration: { density: "compact", show_description: false },
};

function request(method: string, expectedOrganization?: string, body?: unknown): Request {
  const headers = new Headers({ "Idempotency-Key": OPERATION });
  if (expectedOrganization !== undefined) {
    headers.set("X-Expected-Organization-Id", expectedOrganization);
  }
  if (body !== undefined) headers.set("content-type", "application/json");
  return new Request("http://localhost/api/v1/extensions", {
    method,
    headers,
    body: body === undefined ? undefined : JSON.stringify(body),
  });
}

const routes: Array<{
  name: string;
  call: (expectedOrganization?: string) => Promise<Response>;
}> = [
  {
    name: "lista",


    call: (org) => (list as (request: Request) => Promise<Response>)(request("GET", org)),
  },
  {
    name: "guia",
    call: (org) => guide(request("GET", org), { params: Promise.resolve({ id: INSTALLATION }) }),
  },
  {
    name: "configuração",
    call: (org) =>
      configure(request("PUT", org, configuration), {
        params: Promise.resolve({ id: INSTALLATION }),
      }),
  },
  {
    name: "abertura de Tarefas",
    call: (org) =>
      open(request("POST", org, { capability: "tasks.open", expected_revision: 0, card_id: "prioridades" }), {
        params: Promise.resolve({ id: INSTALLATION }),
      }),
  },
  {
    name: "recibo",
    call: (org) => receipt(request("GET", org), { params: Promise.resolve({ id: OPERATION }) }),
  },
];

beforeEach(() => {
  vi.clearAllMocks();
  mocks.role.mockResolvedValue({
    ok: true,
    user: { id: ACTOR, idioma: "pt-BR", is_platform_admin: false, support: null },
    org: { orgId: ORGANIZATION_B, role: "admin" },
  });
  mocks.list.mockResolvedValue({ organization_id: ORGANIZATION_B });
  mocks.guide.mockResolvedValue({ organization_id: ORGANIZATION_B, revision: 0 });
  mocks.configure.mockResolvedValue({ id: OPERATION, organization_id: ORGANIZATION_B });
  mocks.receipt.mockResolvedValue({ id: OPERATION, organization_id: ORGANIZATION_B });
});

function expectInEffectOrRead(): void {
  expect(mocks.list).not.toHaveBeenCalled();
  expect(mocks.guide).not.toHaveBeenCalled();
  expect(mocks.configure).not.toHaveBeenCalled();
  expect(mocks.receipt).not.toHaveBeenCalled();
}

describe("extension context and cookies shared between tabs", () => {
  it.each(routes)("$name rejects presented A when cookie already selects B", async ({ call }) => {
    const response = await call(ORGANIZATION_A);
    expect(response.status).toBe(409);
    expect((await response.json()).error.code).toBe("extension_context_changed");
    expectInEffectOrRead();
  });

  it.each(routes)("$name requires an explicit precondition", async ({ call }) => {
    const response = await call();
    expect(response.status).toBe(400);
    expect((await response.json()).error.code).toBe("validation_failed");
    expectInEffectOrRead();
  });

  it("malformed precondition neither selects organization nor queries service", async () => {
    const response = await routes[0]!.call("b0000000-0000-4000-8000-000000000002,other");
    expect(response.status).toBe(400);
    expectInEffectOrRead();
  });

  it("configures canonical organization when contexts match", async () => {
    const response = await routes[2]!.call(ORGANIZATION_B);
    expect(response.status).toBe(200);
    expect(mocks.configure).toHaveBeenCalledWith(
      ACTOR,
      ORGANIZATION_B,
      INSTALLATION,
      OPERATION,
      configuration,
    );
    expect((await response.json()).data.organization_id).toBe(ORGANIZATION_B);
  });

  it("body organization never overrides cookie authority", async () => {
    const response = await configure(
      request("PUT", ORGANIZATION_B, { ...configuration, organization_id: ORGANIZATION_A }),
      { params: Promise.resolve({ id: INSTALLATION }) },
    );
    expect(response.status).toBe(422);
    expectInEffectOrRead();
  });

  it("opening verifies the card exists in the current version", async () => {
    const card = (id: string) => ({ id, action: { capability: "tasks.open" } });
    mocks.guide.mockResolvedValue({
      organization_id: ORGANIZATION_B,
      revision: 2,
      manifest: { contributions: { crm_cards: [card("prioridades")] } },
    });
    const openLocal = (cardId: string) =>
      open(request("POST", ORGANIZATION_B, { capability: "tasks.open", expected_revision: 2, card_id: cardId }), {
        params: Promise.resolve({ id: INSTALLATION }),
      });

    const existing = await openLocal("prioridades");
    expect(existing.status).toBe(200);
    expect((await existing.json()).data).toEqual({ href: "/app/tasks" });


    const absent = await openLocal("card-que-saiu");
    expect(absent.status).toBe(409);
    expect((await absent.json()).error.code).toBe("extension_card_unavailable");
  });

  it("role guard precedes client-provided context", async () => {
    mocks.role.mockResolvedValue({ ok: false, response: new Response(null, { status: 403 }) });
    const response = await routes[2]!.call(ORGANIZATION_B);
    expect(response.status).toBe(403);
    expectInEffectOrRead();
  });
});
