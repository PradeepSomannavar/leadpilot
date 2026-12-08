import { beforeEach, describe, expect, it, vi } from "vitest";
import { updateGoogleAdsConnection } from "@/app/actions/settings/updateGoogleAdsConnection";

const mock = vi.hoisted(() => ({
  user: vi.fn(),
  org: vi.fn(),
  mfa: vi.fn(),
  support: vi.fn(),
  admin: vi.fn(),
  audit: vi.fn(),
}));
vi.mock("@/lib/auth/server", () => ({
  loadAuthUser: mock.user,
  resolveActiveOrg: mock.org,
  isMfaOutstanding: mock.mfa,
}));
vi.mock("@/lib/impersonate/support", () => ({ supportWriteError: mock.support }));
vi.mock("@/lib/supabase/admin", () => ({ createAdminClient: mock.admin }));
vi.mock("@/lib/audit", () => ({ audit: mock.audit }));
vi.mock("next/cache", () => ({ revalidatePath: vi.fn() }));
vi.mock("next/headers", () => ({ headers: async () => new Headers() }));

const input = {
  customer_id: "123-456-7890",
  conversion_action_id: "11",
  enabled: true,
  purchase_value_mode: "quando_houver" as const,
  purchase_category: "PURCHASE" as const,
  send_hashed_phone: true,
};
let patches: Record<string, unknown>[];
let filters: Array<[string, unknown]>;
let rows: Array<{ id: string }>;
beforeEach(() => {
  vi.clearAllMocks();
  patches = [];
  filters = [];
  rows = [{ id: "conexao" }];
  mock.user.mockResolvedValue({ id: "u", is_platform_admin: false });
  mock.org.mockResolvedValue({ orgId: "org-autenticada", role: "admin" });
  mock.support.mockReturnValue(false);
  mock.mfa.mockResolvedValue(false);
  mock.admin.mockReturnValue({
    from: () => {
      const q = {
        update: (v: Record<string, unknown>) => {
          patches.push(v);
          return q;
        },
        eq: (k: string, v: unknown) => {
          filters.push([k, v]);
          return q;
        },
        select: () => Promise.resolve({ data: rows, error: null }),
      };
      return q;
    },
  });
});

describe("Google Ads connection", () => {
  it("records the account, sale, value mode and telephone number in the authenticated organization", async () => {
    expect(await updateGoogleAdsConnection(input)).toEqual({ ok: true });
    expect(filters).toContainEqual(["organization_id", "org-autenticada"]);
    expect(filters).toContainEqual(["platform", "google_ads"]);
    expect(patches[0]).toMatchObject({
      google_customer_id: "1234567890",
      google_conversion_action_id: "11",
      google_purchase_value_mode: "quando_houver",
      google_purchase_category: "PURCHASE",
      google_send_hashed_phone: true,
    });
    expect(mock.audit).toHaveBeenCalledOnce();
  });
  it("accepts connection only in steps, without sales action", async () => {
    expect(await updateGoogleAdsConnection({ ...input, conversion_action_id: "" })).toEqual({
      ok: true,
    });
    expect(patches[0]).toMatchObject({ google_conversion_action_id: null });
  });
  it("refuses category and value mode out of vocabulary", async () => {
    expect(
      await updateGoogleAdsConnection({ ...input, purchase_category: "VENDA" as never }),
    ).toMatchObject({ error: "validation_failed" });
    expect(
      await updateGoogleAdsConnection({ ...input, purchase_value_mode: "zero" as never }),
    ).toMatchObject({ error: "validation_failed" });
    expect(patches).toHaveLength(0);
  });
  it("old client that doesn't send new fields doesn't overwrite them", async () => {
    const {
      purchase_value_mode: m,
      purchase_category: c,
      send_hashed_phone: t,
      ...old
    } = input;
    expect(await updateGoogleAdsConnection(old)).toEqual({ ok: true });
    expect(patches[0]).not.toHaveProperty("google_purchase_value_mode");
    expect(patches[0]).not.toHaveProperty("google_send_hashed_phone");
  });
  it("without authorization from Google the line does not exist and the screen tells you what to do", async () => {
    rows = [];
    expect(await updateGoogleAdsConnection(input)).toMatchObject({
      error: "erro_ao_gravar",
      details: "connect with Google first",
    });
  });
  it.each(["agent", "viewer", "manager"])("paper %s does not change the connection", async (role) => {
    mock.org.mockResolvedValue({ orgId: "org-autenticada", role });
    expect(await updateGoogleAdsConnection(input)).toMatchObject({ error: "forbidden_role" });
    expect(mock.admin).not.toHaveBeenCalled();
  });
  it("Read-only support and pending MFA block writing", async () => {
    mock.support.mockReturnValue(true);
    expect(await updateGoogleAdsConnection(input)).toMatchObject({ error: "forbidden_role" });
    mock.support.mockReturnValue(false);
    mock.mfa.mockResolvedValue(true);
    expect(await updateGoogleAdsConnection(input)).toMatchObject({ error: "mfa_required" });
    expect(patches).toHaveLength(0);
  });
});
