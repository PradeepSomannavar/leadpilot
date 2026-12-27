import { beforeEach, describe, expect, it, vi } from "vitest";
import { NextRequest } from "next/server";
import { loadAuthUser } from "@/lib/auth/server";
import { requireRole } from "@/lib/auth/require-role";
import { createAdminClient } from "@/lib/supabase/admin";
import { audit } from "@/lib/audit";
import { fail } from "@/lib/api/wrappers";
import { GET, PATCH } from "./route";

vi.mock("@/lib/auth/server", () => ({ loadAuthUser: vi.fn() }));
vi.mock("@/lib/auth/require-role", () => ({ requireRole: vi.fn() }));
vi.mock("@/lib/supabase/admin", () => ({ createAdminClient: vi.fn() }));
vi.mock("@/lib/audit", () => ({ audit: vi.fn() }));
const org = "11111111-1111-4111-8111-111111111111";
const channel = "22222222-2222-4222-8222-222222222222";
const phone = "+5511999998888";
const filters: Record<string, unknown> = {};
const rpc = vi.fn();
const row = { id: channel, organization_id: org, archived_at: null, metadata: { ai_gate: "allowlist", ai_gate_mode: "pre_go_live", ai_test_phone_numbers: [phone], segredo_do_transporte: "nao-expor" } };
const context = (id = channel) => ({ params: Promise.resolve({ id }) });
const req = (body: unknown = {}) => new NextRequest("http://localhost/api/v1/channel-sessions/" + channel + "/ai-access", { method: "PATCH", body: JSON.stringify(body) });

beforeEach(() => {
  vi.clearAllMocks();
  vi.mocked(loadAuthUser).mockResolvedValue(null);
  for (const k of Object.keys(filters)) delete filters[k];
  vi.mocked(requireRole).mockResolvedValue({ ok: true, user: { id: org }, org: { orgId: org, role: "admin" } } as Awaited<ReturnType<typeof requireRole>>);
  const query = {
    select: () => query,
    eq: (k: string, v: unknown) => { filters[k] = v; return query; },
    is: (k: string, v: unknown) => { filters[k] = v; return query; },
    maybeSingle: async () => ({ data: Object.entries(filters).every(([k,v]) => row[k as keyof typeof row] === v) ? row : null, error: null }),
  };
  rpc.mockResolvedValue({ data: 1, error: null });
  vi.mocked(createAdminClient).mockReturnValue({ from: () => query, rpc } as unknown as ReturnType<typeof createAdminClient>);
});

describe("AI access configuration", () => {
  it("requires admin for reads and writes and does not query the DB when denied", async () => {
    vi.mocked(requireRole).mockResolvedValue({ ok: false, response: fail("forbidden", "Acesso negado.", 403) });
    expect((await GET(req(), context())).status).toBe(403);
    expect((await PATCH(req(), context())).status).toBe(403);
    expect(requireRole).toHaveBeenCalledWith("admin", expect.objectContaining({ allowPlatformAdmin: true }));
    expect(createAdminClient).not.toHaveBeenCalled();
  });
  it("read-only support denies mutation before service-role access and auditing", async () => {
    vi.mocked(loadAuthUser).mockResolvedValue({ id: org, is_platform_admin: true,
      support: { organization_id: org, status: "active", access_mode: "support_readonly" },
    } as Awaited<ReturnType<typeof loadAuthUser>>);
    const response = await PATCH(req({ mode: "open", test_phone_numbers: [] }), context());
    expect(response.status).toBe(403);
    expect((await response.json()).error.code).toBe("forbidden");
    expect(requireRole).not.toHaveBeenCalled();
    expect(createAdminClient).not.toHaveBeenCalled();
    expect(rpc).not.toHaveBeenCalled();
    expect(audit).not.toHaveBeenCalled();
  });
  it("returns only mode and phone numbers, scoped to the organization and active channel", async () => {
    const response = await GET(req(), context());
    expect((await response.json()).data).toEqual({ mode: "pre_go_live", test_phone_numbers: [phone] });
    expect(filters).toEqual({ organization_id: org, id: channel, archived_at: null });
    expect((await GET(req(), context(org))).status).toBe(404);
  });
  it("normalizes the list, ignores the body organization, and audits without phone numbers", async () => {
    const response = await PATCH(req({ mode: "pre_go_live", test_phone_numbers: ["+55 (11) 99999-8888", phone], organization_id: channel }), context());
    expect(response.status).toBe(200);
    expect(rpc).toHaveBeenCalledWith("fn_configure_channel_pre_go_live", { p_org: org, p_canal: channel, p_modo: "pre_go_live", p_numeros: [phone] });
    expect(audit).toHaveBeenCalledWith(expect.objectContaining({ action: "channel.ai_access_updated", metadata: { mode: "pre_go_live", test_phone_numbers_count: 1 } }));
    expect(JSON.stringify(vi.mocked(audit).mock.calls)).not.toContain(phone);
  });
  it("rejects an invalid list or mode without changes", async () => {
    for (const body of [{ mode: "open" }, { mode: "allowlist", test_phone_numbers: [] }, { mode: "open", test_phone_numbers: ["abc5511999998888"] }]) {
      expect((await PATCH(req(body), context())).status).toBe(422);
    }
    expect(rpc).not.toHaveBeenCalled();
  });
  it("does not announce success or audit a database failure or missing channel", async () => {
    rpc.mockResolvedValueOnce({ data: 0, error: null });
    expect((await PATCH(req({ mode: "open", test_phone_numbers: [] }), context())).status).toBe(404);
    rpc.mockResolvedValueOnce({ data: null, error: { message: "rpc ausente" } });
    expect((await PATCH(req({ mode: "open", test_phone_numbers: [] }), context())).status).toBe(500);
    expect(audit).not.toHaveBeenCalled();
  });
});
