import { beforeEach, describe, expect, it, vi } from "vitest";

vi.mock("next/headers", () => ({ headers: async () => new Headers() }));
vi.mock("next/cache", () => ({ revalidatePath: vi.fn() }));
vi.mock("@/lib/audit", () => ({ audit: vi.fn(async () => undefined) }));
vi.mock("@/lib/auth/server", () => ({
  loadAuthUser: vi.fn(),
  resolveActiveOrg: vi.fn(),
  isMfaOutstanding: vi.fn(async () => false),
}));
vi.mock("@/lib/supabase/admin", () => ({ createAdminClient: vi.fn() }));

import { loadAuthUser, resolveActiveOrg } from "@/lib/auth/server";
import { createAdminClient } from "@/lib/supabase/admin";
import { SUPPORTED_CURRENCIES } from "@/lib/money";
import { tenantSchema } from "@/lib/schemas/settings";

const ORG_ID = "22222222-2222-4222-8222-222222222222";


let updated: Record<string, unknown> | null = null;

let orgIdUpdated: string | null = null;

function adminFalse() {
  return {
    from: () => ({
      select: () => ({
        eq: () => ({ maybeSingle: async () => ({ data: { settings: {} }, error: null }) }),
      }),
      update: (row: Record<string, unknown>) => {
        updated = row;
        return {
          eq: async (column: string, value: string) => {
            orgIdUpdated = value;
            return { error: null };
          },
        };
      },
    }),
    rpc: () => Promise.resolve({ error: null }),
  };
}

function entry(over: Record<string, unknown> = {}) {
  return {
    display_name: "Store",
    legal_name: "Loja SA",
    cnpj: null,
    timezone: "America/Sao_Paulo",
    locale: "en",
    currency: "MXN",
    media_retention_days: 365,
    media_retention_enforced: true,
    dpo_email: null,
    privacy_policy_url: null,
    ...over,
  };
}

beforeEach(() => {
  vi.clearAllMocks();
  updated = null;
  orgIdUpdated = null;
  vi.mocked(loadAuthUser).mockResolvedValue({
    id: "u1",
    is_platform_admin: false,
  } as never);
  vi.mocked(resolveActiveOrg).mockResolvedValue({
    orgId: ORG_ID,
    role: "admin",
  } as never);
  vi.mocked(createAdminClient).mockReturnValue(adminFalse() as never);
});

describe("the organization's currency", () => {
  it("records the chosen currency, not the default", async () => {
    const { updateTenant } = await import("@/app/actions/settings/updateTenant");

    const r = await updateTenant(entry() as never);

    expect(r).toEqual({ ok: true });


    expect(updated).toMatchObject({ currency: "MXN" });
    expect(updated).not.toHaveProperty("settings");
    expect(orgIdUpdated).toBe(ORG_ID);
  });

  it("refuse currency if the product is not suitable, before the bank", () => {
    const r = tenantSchema.safeParse(entry({ currency: "XXX" }));

    expect(r.success).toBe(false);
  });

  it("accepts every currency on the list served", () => {
    for (const moeda of SUPPORTED_CURRENCIES) {
      expect(tenantSchema.safeParse(entry({ currency: moeda })).success).toBe(true);
    }
  });

  it("the screen selector reads the same list as the schema", async () => {
    const source = await import("node:fs").then((fs) =>
      fs.readFileSync("app/app/settings/tenant/_form.tsx", "utf-8"),
    );

    expect(source).toContain("SUPPORTED_CURRENCIES");

    for (const moeda of SUPPORTED_CURRENCIES) {
      expect(source).not.toContain(`"${moeda}"`);
    }
  });
});
