import { NextRequest } from "next/server";
import { beforeEach, describe, expect, it, vi } from "vitest";

import { requireRole } from "@/lib/auth/require-role";
import { requireSupportWrite } from "@/lib/impersonate/support";
import { createClient } from "@/lib/supabase/server";
import { createAdminClient } from "@/lib/supabase/admin";
import { isModuleEnabled } from "@/lib/installation/modules";

vi.mock("@/lib/auth/require-role", () => ({ requireRole: vi.fn() }));
vi.mock("@/lib/impersonate/support", () => ({ requireSupportWrite: vi.fn(async () => null) }));
vi.mock("@/lib/supabase/server", () => ({ createClient: vi.fn() }));
vi.mock("@/lib/supabase/admin", () => ({ createAdminClient: vi.fn() }));
vi.mock("@/lib/audit", () => ({ audit: vi.fn(async () => undefined) }));
vi.mock("@/lib/installation/modules", () => ({ isModuleEnabled: vi.fn(async () => true) }));

const ORG_ID = "22222222-2222-4222-8222-222222222222";
const USER_ID = "11111111-1111-4111-8111-111111111111";

function setUpTestWorld(storedProposals: Record<string, unknown> = {}) {
  vi.mocked(requireRole).mockResolvedValue({
    ok: true,
    user: { id: USER_ID, idioma: "pt-BR" },
    org: { orgId: ORG_ID },
  } as never);

  let storedValue: Record<string, unknown> | null = null;
  const settings = { proposals: storedProposals };
  const client = {
    from: (table: string) => {
      if (table !== "organizations") throw new Error(`tabela não mockada: ${table}`);
      return {
        select: () => ({
          eq: () => ({
            single: async () => ({ data: { settings }, error: null }),
          }),
        }),
        update: (patch: Record<string, unknown>) => ({
          eq: async () => {
            storedValue = (patch.settings as { proposals: Record<string, unknown> }).proposals;
            return { error: null };
          },
        }),
      };
    },
  };
  vi.mocked(createClient).mockResolvedValue(client as never);
  vi.mocked(createAdminClient).mockReturnValue(client as never);

  return {
    get gravado() {
      return storedValue;
    },
    async GET() {
      const { GET } = await import("./route");
      const res = await GET();
      return { status: res.status, body: await res.clone().json() };
    },
    async PATCH(requestBody: unknown) {
      const { PATCH } = await import("./route");
      const res = await PATCH(
        new NextRequest("http://localhost/api/v1/settings/proposals", {
          method: "PATCH",
          body: JSON.stringify(requestBody),
          headers: { "content-type": "application/json" },
        }),
      );
      return { status: res.status, body: await res.clone().json() };
    },
  };
}

describe("GET /api/v1/settings/proposals", () => {
  beforeEach(() => vi.restoreAllMocks());

  it("with no stored followup_dias, returns the default 3 (N2)", async () => {
    const testWorld = setUpTestWorld({ enabled: true, default_valid_days: 15, default_conditions: null });
    const res = await testWorld.GET();
    expect(res.status).toBe(200);
    expect(res.body.data).toMatchObject({ followup_dias: 3 });
  });

  it("with a stored followup_dias, returns that value", async () => {
    const testWorld = setUpTestWorld({ enabled: true, default_valid_days: 15, default_conditions: null, followup_dias: 7 });
    const res = await testWorld.GET();
    expect(res.status).toBe(200);
    expect(res.body.data).toMatchObject({ followup_dias: 7 });
  });
});

describe("PATCH /api/v1/settings/proposals", () => {
  beforeEach(() => vi.restoreAllMocks());

  it("saves followup_dias (N2)", async () => {
    const testWorld = setUpTestWorld({ enabled: true, default_valid_days: 15, default_conditions: null });
    const res = await testWorld.PATCH({ enabled: true, default_valid_days: 15, default_conditions: null, followup_dias: 7 });
    expect(res.status).toBe(200);
    expect(testWorld.gravado).toMatchObject({ followup_dias: 7 });
  });

  it("old UI without followup_dias in the body gets 200, not 422, and keeps the stored value", async () => {
    const testWorld = setUpTestWorld({ enabled: true, default_valid_days: 15, default_conditions: null, followup_dias: 7 });
    const res = await testWorld.PATCH({ enabled: true, default_valid_days: 20, default_conditions: null });
    expect(res.status).toBe(200);
    expect(testWorld.gravado).toMatchObject({ default_valid_days: 20, followup_dias: 7 });
  });

  it("invalid followup_dias (negative) → 422 and nothing saved", async () => {
    const testWorld = setUpTestWorld({});
    const res = await testWorld.PATCH({ enabled: true, default_valid_days: 15, default_conditions: null, followup_dias: -1 });
    expect(res.status).toBe(422);
    expect(testWorld.gravado).toBeNull();
  });
});

describe("Proposals module disabled for the INSTALLATION (doc 79)", () => {
  it("⭐ GET and PATCH: 404 — no company sees or enables it, and nothing is saved", async () => {
    vi.mocked(isModuleEnabled).mockResolvedValue(false);
    const testWorld = setUpTestWorld({ enabled: false, default_valid_days: 15, default_conditions: null });
    expect((await testWorld.GET()).status).toBe(404);
    const res = await testWorld.PATCH({ enabled: true, default_valid_days: 15, default_conditions: null });
    expect(res.status).toBe(404);
    expect(testWorld.gravado).toBeNull();
    expect(isModuleEnabled).toHaveBeenCalledWith(expect.anything(), "propostas");
    vi.mocked(isModuleEnabled).mockResolvedValue(true);
  });
});
