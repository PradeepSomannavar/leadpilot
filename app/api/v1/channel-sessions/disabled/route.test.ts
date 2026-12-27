import { beforeEach, describe, expect, it, vi } from "vitest";
import { NextRequest } from "next/server";

import { loadAuthUser } from "@/lib/auth/server";
import { requireRole } from "@/lib/auth/require-role";
import { createAdminClient } from "@/lib/supabase/admin";
import { audit } from "@/lib/audit";
import { fail } from "@/lib/api/wrappers";
import { PATCH, MAX_BATCH_SIZE } from "./route";

vi.mock("@/lib/auth/server", () => ({ loadAuthUser: vi.fn() }));
vi.mock("@/lib/auth/require-role", () => ({ requireRole: vi.fn() }));
vi.mock("@/lib/supabase/admin", () => ({ createAdminClient: vi.fn() }));
vi.mock("@/lib/audit", () => ({ audit: vi.fn() }));

const org = "11111111-1111-4111-8111-111111111111";
const actor = "99999999-9999-4999-8999-999999999999";
const A = "aaaaaaaa-aaaa-4aaa-8aaa-aaaaaaaaaaaa";
const B = "bbbbbbbb-bbbb-4bbb-8bbb-bbbbbbbbbbbb";
const C = "cccccccc-cccc-4ccc-8ccc-cccccccccccc";
const DISAPPEARED = "dddddddd-dddd-4ddd-8ddd-dddddddddddd";
/** `n` distinct, valid UUIDs — measure the cap boundary with IDs the format accepts. */
const batch = (n: number) =>
  Array.from({ length: n }, (_, i) => `aaaaaaaa-aaaa-4aaa-8aaa-${i.toString(16).padStart(12, "0")}`);

/** Rows returned by the read (the mock's `in` filter already narrows to requested IDs). */
let rows: { id: string; metadata: Record<string, unknown> | null; archived_at: string | null }[] = [];
/** Filters applied to the read — this is how tenant isolation is proven. */
let filters: Record<string, unknown> = {};
let rpc: ReturnType<typeof vi.fn>;
/** Per-channel RPC behavior: 1 = changed, 0 = missing/archived during the race. */
let rpcBehavior: (channel: string) => { data: unknown; error: unknown };

const enabled = (id: string, over: Partial<{ metadata: Record<string, unknown> | null; archived_at: string | null }> = {}) => ({
  id,
  metadata: {},
  archived_at: null,
  ...over,
});

const req = (body: unknown) =>
  new NextRequest("http://localhost/api/v1/channel-sessions/disabled", {
    method: "PATCH",
    body: JSON.stringify(body),
  });

beforeEach(() => {
  vi.clearAllMocks();
  rows = [];
  filters = {};
  rpcBehavior = () => ({ data: 1, error: null });
  vi.mocked(loadAuthUser).mockResolvedValue(null);
  vi.mocked(requireRole).mockResolvedValue({
    ok: true,
    user: { id: actor },
    org: { orgId: org, role: "admin" },
  } as Awaited<ReturnType<typeof requireRole>>);

  rpc = vi.fn(async (_name: string, args: { p_canal: string }) => rpcBehavior(args.p_canal));

  const query = {
    select: () => query,
    eq: (key: string, value: unknown) => {
      filters[key] = value;
      return query;
    },
    in: (key: string, ids: string[]) => {
      filters[key] = ids;
      return Promise.resolve({ data: rows.filter((l) => ids.includes(l.id)), error: null });
    },
  };
  vi.mocked(createAdminClient).mockReturnValue({ from: () => query, rpc } as unknown as ReturnType<
    typeof createAdminClient
  >);
});

describe("bulk pause/resume action", () => {
  it("without the admin role, returns 403 and performs no reads or audits", async () => {
    vi.mocked(requireRole).mockResolvedValue({ ok: false, response: fail("forbidden", "Acesso negado.", 403) });
    const response = await PATCH(req({ disabled: true, ids: [A] }));
    expect(response.status).toBe(403);
    expect(createAdminClient).not.toHaveBeenCalled();
    expect(rpc).not.toHaveBeenCalled();
    expect(audit).not.toHaveBeenCalled();
  });

  it("read-only support is blocked before the service role and audit", async () => {
    vi.mocked(loadAuthUser).mockResolvedValue({
      id: actor,
      is_platform_admin: true,
      support: { organization_id: org, status: "active", access_mode: "support_readonly" },
    } as Awaited<ReturnType<typeof loadAuthUser>>);
    const response = await PATCH(req({ disabled: true, ids: [A] }));
    expect(response.status).toBe(403);
    expect(requireRole).not.toHaveBeenCalled();
    expect(createAdminClient).not.toHaveBeenCalled();
    expect(audit).not.toHaveBeenCalled();
  });

  it("three enabled channels: one action pauses all 3 and audits one event per channel with the actor", async () => {
    rows = [enabled(A), enabled(B), enabled(C)];
    const response = await PATCH(req({ disabled: true, ids: [A, B, C] }));
    expect(response.status).toBe(200);
    expect(await response.json()).toEqual({
      data: { disabled: true, pedidos: 3, alterados: 3, jaEstavam: 0, arquivados: 0, falharam: [] },
    });
    // Scope: the read uses the session's ORGANIZATION, never the body.
    expect(filters).toMatchObject({ organization_id: org, id: [A, B, C] });
    expect(rpc).toHaveBeenCalledTimes(3);
    for (const channel of [A, B, C]) {
      expect(rpc).toHaveBeenCalledWith("fn_definir_canal_desativado", {
        p_org: org,
        p_canal: channel,
        p_desativado: true,
      });
    }
    // One audit PER CHANNEL, with the actor — and all three events from the SAME request.
    expect(audit).toHaveBeenCalledTimes(3);
    const calls = vi.mocked(audit).mock.calls.map(([event]) => event);
    expect(calls.map((e) => e.resourceId).sort()).toEqual([A, B, C].sort());
    expect(calls.every((e) => e.action === "channel.disabled")).toBe(true);
    expect(calls.every((e) => e.actorUserId === actor && e.organizationId === org)).toBe(true);
    expect(new Set(calls.map((e) => e.requestId)).size).toBe(1);
  });

  it("repeating the same action changes nothing and creates no new audit", async () => {
    rows = [enabled(A, { metadata: { disabled: true } }), enabled(B, { metadata: { disabled: true } })];
    const response = await PATCH(req({ disabled: true, ids: [A, B] }));
    expect(response.status).toBe(200);
    expect((await response.json()).data).toEqual({
      disabled: true,
      pedidos: 2,
      alterados: 0,
      jaEstavam: 2,
      arquivados: 0,
      falharam: [],
    });
    expect(rpc).not.toHaveBeenCalled();
    expect(audit).not.toHaveBeenCalled();
  });

  it("archived channels are excluded: no RPC, no audit, and no error", async () => {
    rows = [enabled(A), enabled(B, { archived_at: "2026-09-01T00:00:00Z" })];
    const response = await PATCH(req({ disabled: true, ids: [A, B] }));
    expect(response.status).toBe(200);
    expect((await response.json()).data).toEqual({
      disabled: true,
      pedidos: 2,
      alterados: 1,
      jaEstavam: 0,
      arquivados: 1,
      falharam: [],
    });
    expect(rpc).toHaveBeenCalledTimes(1);
    expect(rpc).toHaveBeenCalledWith("fn_definir_canal_desativado", {
      p_org: org,
      p_canal: A,
      p_desativado: true,
    });
    expect(audit).toHaveBeenCalledTimes(1);
    expect(vi.mocked(audit).mock.calls[0]?.[0].resourceId).toBe(A);
  });

  it("partial failure lists failed IDs and does not claim total success", async () => {
    rows = [enabled(A), enabled(B), enabled(C)];
    rpcBehavior = (channel) =>
      channel === B
        ? { data: null, error: { message: "rpc estourou" } }
        : channel === C
          ? { data: 0, error: null } // archived during the race: 0 rows changed
          : { data: 1, error: null };
    const response = await PATCH(req({ disabled: true, ids: [A, B, C] }));
    expect(response.status).toBe(200);
    expect((await response.json()).data).toEqual({
      disabled: true,
      pedidos: 3,
      alterados: 1,
      jaEstavam: 0,
      arquivados: 0,
      falharam: [B, C],
    });
    expect(audit).toHaveBeenCalledTimes(1);
    expect(vi.mocked(audit).mock.calls[0]?.[0].resourceId).toBe(A);
  });

  it("an ID missing from this organization is included in failures, in the requested order", async () => {
    rows = [enabled(A)];
    const response = await PATCH(req({ disabled: true, ids: [DISAPPEARED, A] }));
    expect(response.status).toBe(200);
    expect((await response.json()).data).toEqual({
      disabled: true,
      pedidos: 2,
      alterados: 1,
      jaEstavam: 0,
      arquivados: 0,
      falharam: [DISAPPEARED],
    });
    expect(audit).toHaveBeenCalledTimes(1);
  });

  it("resuming uses the SAME RPC with p_desativado false and audits channel.enabled", async () => {
    rows = [enabled(A, { metadata: { disabled: true } }), enabled(B, { metadata: { disabled: true } })];
    const response = await PATCH(req({ disabled: false, ids: [A, B] }));
    expect(response.status).toBe(200);
    expect((await response.json()).data).toMatchObject({ disabled: false, alterados: 2, falharam: [] });
    expect(rpc).toHaveBeenCalledWith("fn_definir_canal_desativado", {
      p_org: org,
      p_canal: A,
      p_desativado: false,
    });
    expect(vi.mocked(audit).mock.calls.every(([event]) => event.action === "channel.enabled")).toBe(true);
  });

  it("a duplicate ID in the request becomes a single action", async () => {
    rows = [enabled(A)];
    const response = await PATCH(req({ disabled: true, ids: [A, A, A] }));
    expect((await response.json()).data).toMatchObject({ pedidos: 1, alterados: 1 });
    expect(rpc).toHaveBeenCalledTimes(1);
    expect(audit).toHaveBeenCalledTimes(1);
  });

  it("an invalid body is rejected with 422 before any read", async () => {
    for (const body of [
      null,
      { ids: [A] },
      { disabled: "sim", ids: [A] },
      { disabled: true, ids: [] },
      { disabled: true, ids: ["nao-e-uuid"] },
      // VALID UUIDs: malformed IDs would be rejected by format with 422, and removing
      // `.max(MAX_LOTE)` from the route would make this case pass incorrectly.
      { disabled: true, ids: batch(MAX_BATCH_SIZE + 1) },
      { disabled: true, ids: [A], descarte: true },
    ]) {
      const response = await PATCH(req(body));
      expect(response.status, JSON.stringify(body)).toBe(422);
      expect((await response.json()).error.code).toBe("validation_failed");
    }
    expect(createAdminClient).not.toHaveBeenCalled();
    expect(audit).not.toHaveBeenCalled();
  });

  it("exactly MAX_LOTE IDs pass the cap (51 is rejected)", async () => {
    const ids = batch(MAX_BATCH_SIZE);
    const response = await PATCH(req({ disabled: true, ids }));
    expect(response.status).toBe(200);
    // `rows` is empty: none exist in this organization, so all 50 are failures.
    expect((await response.json()).data).toMatchObject({ pedidos: MAX_BATCH_SIZE, alterados: 0, falharam: ids });
  });
});
