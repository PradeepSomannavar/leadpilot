import { beforeEach, describe, expect, it, vi } from "vitest";
import { NextRequest } from "next/server";

import { requirePlatformAdmin } from "@/lib/auth/requirePlatformAdmin";
import { createAdminClient } from "@/lib/supabase/admin";
import { valoresDoCheckNoBaseline } from "@/tests/helpers/baseline-check";

import { NUVEMSHOP_CLASSIFICATION, type HealthStatus } from "./route";

vi.mock("@/lib/auth/requirePlatformAdmin", async (importOriginal) => ({
  ...(await importOriginal<typeof import("@/lib/auth/requirePlatformAdmin")>()),
  requirePlatformAdmin: vi.fn(),
}));
vi.mock("@/lib/supabase/admin", () => ({ createAdminClient: vi.fn() }));
vi.mock("@/lib/audit", () => ({ audit: vi.fn(async () => undefined) }));

const ADMIN_ID = "11111111-1111-4111-8111-111111111111";
const ORG_ID = "22222222-2222-4222-8222-222222222222";

const DAY = 24 * 60 * 60 * 1000;

function thenable(value: unknown) {
  const builder: Record<string, unknown> = {};
  for (const m of ["select", "eq", "order", "limit"]) {
    builder[m] = () => builder;
  }
  builder.maybeSingle = async () => value;
  builder.then = (resolve: (v: unknown) => unknown) =>
    Promise.resolve(value).then(resolve);
  return builder;
}

function makeAdminStub(nuvemshop: { status: string; expires_at: string | null } | null) {
  return {
    from: (table: string) => {
      if (table === "channel_sessions") return thenable({ data: [], error: null });
      if (table === "tenant_integrations") {
        return thenable({
          data: nuvemshop
            ? [
                {
                  id: "int-1",
                  status: nuvemshop.status,
                  expires_at: nuvemshop.expires_at,
                  last_sync_at: "2026-08-01T10:00:00Z",
                  updated_at: "2026-08-01T10:00:00Z",
                },
              ]
            : [],
          error: null,
        });
      }
      if (table === "ai_budgets") return thenable({ data: [], error: null });
      if (table === "api_audit_log") return thenable({ data: null, error: null });
      throw new Error(`unexpected table ${table}`);
    },
    rpc: async (fn: string) => {
      if (fn !== "fn_gasto_de_ia_do_mes") throw new Error(`unexpected rpc ${fn}`);
      return { data: 0, error: null };
    },
  };
}

async function callRoute(
  nuvemshop: { status: string; expires_at: string | null } | null,
) {
  vi.mocked(createAdminClient).mockReturnValue(makeAdminStub(nuvemshop) as never);
  const { GET } = await import("./route");
  const res = await GET(
    new NextRequest(`http://localhost/api/v1/admin/tenants/${ORG_ID}/health`),
    { params: Promise.resolve({ id: ORG_ID }) },
  );
  const body = (await res.json()) as {
    data: { nuvemshop: { connected: boolean; status: HealthStatus } };
  };
  return body.data.nuvemshop;
}

beforeEach(() => {
  vi.clearAllMocks();
  vi.mocked(requirePlatformAdmin).mockResolvedValue({
    user: { id: ADMIN_ID },
    platformAdmin: { user_id: ADMIN_ID, scope: "full", mfa_required: true },
  } as never);
});

describe("GET /api/v1/admin/tenants/[id]/health — Nuvemshop", () => {
  it("`healthy` (written by the OAuth callback) counts as connected", async () => {
    const nu = await callRoute({
      status: "healthy",
      expires_at: new Date(Date.now() + 90 * DAY).toISOString(),
    });
    expect(nu.connected).toBe(true);
    expect(nu.status).toBe("ok");
  });

  it("an expired token is critical, not just disconnected", async () => {
    const nu = await callRoute({
      status: "token_expired",
      expires_at: new Date(Date.now() - DAY).toISOString(),
    });
    expect(nu.status).toBe("critical");
  });

  it("`disconnected` and missing integrations still count as disconnected", async () => {
    const disconnected = await callRoute({ status: "disconnected", expires_at: null });
    expect(disconnected.connected).toBe(false);
    expect(disconnected.status).toBe("warning");

    const missingRow = await callRoute(null);
    expect(missingRow.connected).toBe(false);
    expect(missingRow.status).toBe("warning");
  });
});

describe("GET /api/v1/admin/tenants/[id]/health — status coverage", () => {
  const DATABASE_STATUSES = valoresDoCheckNoBaseline(
    "tenant_integrations_status_check",
  );

  it("classifies every status accepted by the database", () => {
    for (const status of DATABASE_STATUSES) {
      expect(
        Object.keys(NUVEMSHOP_CLASSIFICATION),
        `status '${status}' sem classificação em NUVEMSHOP_CLASSIFICACAO`,
      ).toContain(status);
    }
  });

  it("returns the declared classification for each status", async () => {
    const expiration = new Date(Date.now() + 90 * DAY).toISOString();
    for (const status of DATABASE_STATUSES) {
      const classification = NUVEMSHOP_CLASSIFICATION[status];
      expect(classification, `status '${status}' sem classificação`).toBeDefined();
      if (!classification) continue;

      const nu = await callRoute({ status, expires_at: expiration });
      expect(nu.status, `saúde de '${status}'`).toBe(classification.saude ?? "ok");
      expect(nu.connected, `vínculo de '${status}'`).toBe(classification.vinculada);
    }
  });

  it("does not treat unknown statuses as healthy", async () => {
    const nu = await callRoute({
      status: "quota_exceeded",
      expires_at: new Date(Date.now() + 90 * DAY).toISOString(),
    });
    expect(DATABASE_STATUSES).not.toContain("quota_exceeded");
    expect(nu.status).toBe("warning");
    expect(nu.connected).toBe(false);
  });
});
