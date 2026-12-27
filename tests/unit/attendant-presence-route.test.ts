import { beforeEach, describe, expect, it, vi } from "vitest";
import { NextRequest } from "next/server";

import { fail } from "@/lib/api/wrappers";
import { requireRole } from "@/lib/auth/require-role";
import { ROLE_RANK, type AuthUser, type Role } from "@/lib/auth/types";
import { requireSupportWrite } from "@/lib/impersonate/support";
import { audit } from "@/lib/audit";

vi.mock("@/lib/auth/require-role", () => ({ requireRole: vi.fn() }));
vi.mock("@/lib/impersonate/support", () => ({ requireSupportWrite: vi.fn(async () => null) }));
vi.mock("@/lib/supabase/server", () => ({ createClient: vi.fn() }));
vi.mock("@/lib/audit", () => ({ audit: vi.fn(async () => {}) }));

const ORG = "22222222-2222-4222-8222-222222222222";
const ANA = "11111111-1111-4111-8111-111111111111";
const BRUNO = "99999999-9999-4999-8999-999999999999";


interface Write {
  tabela: string;
  payload: Record<string, unknown>;
  onConflict: string | undefined;
}

function ofSupabase(rowAlreadyThere = false) {
  const writes: Write[] = [];
  const client = {
    from: (table: string) => ({
      select: () => {
        const q = {
          eq: () => q,
          maybeSingle: async () => ({
            data: rowAlreadyThere ? { user_id: ANA } : null,
            error: null,
          }),
        };
        return q;
      },
      upsert: (payload: Record<string, unknown>, opts?: { onConflict?: string }) => {
        writes.push({ tabela: table, payload, onConflict: opts?.onConflict });
        return {
          select: () => ({
            single: async () => ({
              data: {
                user_id: payload.user_id ?? null,
                last_heartbeat_at: payload.last_heartbeat_at ?? null,
              },
              error: null,
            }),
          }),
        };
      },
    }),
  };
  return { escritas: writes, client };
}

async function withSupabase(rowAlreadyThere = false) {
  const { createClient } = await import("@/lib/supabase/server");
  const dubl = ofSupabase(rowAlreadyThere);
  vi.mocked(createClient).mockResolvedValue(
    dubl.client as unknown as Awaited<ReturnType<typeof createClient>>,
  );
  return dubl;
}

function session(role: Role, id: string = ANA) {
  const user: AuthUser = {
    id,
    email: "ana@example.com",
    full_name: "Ana",
    avatar_url: null,
    is_platform_admin: false,
    idioma: "en" as const,
    organizations: [{ organization_id: ORG, organization_name: "Org", role: role }],
  };
  vi.mocked(requireRole).mockImplementation(async (min: Role) =>
    ROLE_RANK[role] >= ROLE_RANK[min]
      ? { ok: true, user, org: { orgId: ORG, name: "Org", role: role } }
      : { ok: false, response: fail("forbidden_role", `Requer role >= ${min}.`, 403, {}) },
  );
}

function req(bodyLocal: Record<string, unknown> = {}): NextRequest {
  return new NextRequest("http://localhost/api/v1/attendants/presence", {
    method: "POST",
    headers: { "content-type": "application/json" },
    body: JSON.stringify(bodyLocal),
  });
}

async function call(bodyLocal: Record<string, unknown> = {}) {
  const { POST } = await import("@/app/api/v1/attendants/presence/route");
  return POST(req(bodyLocal));
}

beforeEach(() => {
  vi.clearAllMocks();
  vi.mocked(requireSupportWrite).mockResolvedValue(null);
});

describe("POST /api/v1/attendants/presence — the signal sender", () => {
  it("the signal writes `last_heartbeat_at` and NOTHING ELSE: the on-call decision is not included in the payload", async () => {
    session("agent");
    const { escritas: writes } = await withSupabase();

    const res = await call();
    expect(res.status).toBe(200);

    expect(writes).toHaveLength(1);
    const [write] = writes;
    expect(write!.tabela).toBe("attendant_availability");
    expect(write!.onConflict).toBe("organization_id,user_id");

    expect(Object.keys(write!.payload).sort()).toEqual([
      "last_heartbeat_at",
      "organization_id",
      "user_id",
    ]);
    for (const forbidden of ["is_available", "capacity", "schedule", "updated_at"]) {
      expect(write!.payload).not.toHaveProperty(forbidden);
    }

    const stamp = new Date(String(write!.payload.last_heartbeat_at));
    expect(Number.isNaN(stamp.getTime())).toBe(false);
    expect(Date.now() - stamp.getTime()).toBeLessThan(5_000);
  });

  it("the person who stamps is the SESSION: `user_id` in the body of the request is not used", async () => {


    session("agent", ANA);
    const { escritas: writes } = await withSupabase();

    const res = await call({ user_id: BRUNO, is_available: false, capacity: 99 });
    expect(res.status).toBe(200);

    expect(writes[0]!.payload.user_id).toBe(ANA);
    expect(writes[0]!.payload.organization_id).toBe(ORG);
    expect(Object.keys(writes[0]!.payload)).not.toContain("capacity");
  });

  it("the answer tells the signal and its deadline — and nothing about availability", async () => {
    session("agent");
    await withSupabase();

    const body = (await (await call()).json()) as { data: Record<string, unknown> };
    expect(Object.keys(body.data).sort()).toEqual([
      "last_heartbeat_at",
      "presence_expires_at",
      "present",
      "user_id",
    ]);


    expect(body.data).not.toHaveProperty("is_available");
    expect(body.data.present).toBe(true);
    const expires = new Date(String(body.data.presence_expires_at)).getTime();
    expect(expires - Date.now()).toBeGreaterThan(0);
  });

  it("the FIRST beat audits a line — it is the one that inserts and wakes up the routing", async () => {
    session("agent");
    await withSupabase(false);

    const res = await call();
    expect(res.status).toBe(200);

    expect(vi.mocked(audit)).toHaveBeenCalledTimes(1);
    const [entry] = vi.mocked(audit).mock.calls[0] ?? [];
    expect(entry, "audit foi chamado, mas sem entrada").toBeDefined();
    if (!entry) return;
    expect(entry.action).toBe("attendant.presence_started");
    expect(entry.organizationId).toBe(ORG);
    expect(entry.actorUserId).toBe(ANA);
    expect(entry.resourceType).toBe("attendant_availability");
  });

  it("the next beat DOES NOT audit: renewing the stamp is not an effect that anyone feels", async () => {
    session("agent");
    await withSupabase(true);

    const res = await call();
    expect(res.status).toBe(200);

    expect(vi.mocked(audit)).not.toHaveBeenCalled();
  });

  it("viewer does not emit a signal (the route requires agent+)", async () => {
    session("viewer");
    const { escritas: writes } = await withSupabase();

    const res = await call();
    expect(res.status).toBe(403);
    expect(writes).toHaveLength(0);
  });

  it("support session (impersonation) does not issue presence on behalf of anyone", async () => {
    session("agent");
    vi.mocked(requireSupportWrite).mockResolvedValueOnce(
      fail("forbidden", "Este acompanhamento permite somente leitura.", 403),
    );
    const { escritas: writes } = await withSupabase();

    const res = await call();
    expect(res.status).toBe(403);
    expect(writes).toHaveLength(0);
  });
});
