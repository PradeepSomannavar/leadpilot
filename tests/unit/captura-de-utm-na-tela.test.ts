import { beforeEach, describe, expect, it, vi } from "vitest";

const USER = "11111111-1111-4111-8111-111111111111";
const ORG = "22222222-2222-4222-8222-222222222222";

let role = "admin";
let mfaDevendo = false;
let userLogged = true;
const upserts: Array<{ tabela: string; valores: Record<string, unknown>; opcoes: unknown }> = [];
const auditorias: Array<Record<string, unknown>> = [];

vi.mock("@/lib/auth/server", () => ({
  loadAuthUser: async () => (userLogged ? { id: USER, is_platform_admin: false } : null),
  resolveActiveOrg: async () => ({ orgId: ORG, role: role, name: "Acme" }),
  isMfaOutstanding: async () => mfaDevendo,
}));
vi.mock("@/lib/impersonate/support", () => ({ supportWriteError: () => false }));
vi.mock("@/lib/audit", () => ({
  audit: async (entry: Record<string, unknown>) => {
    auditorias.push(entry);
  },
}));
vi.mock("next/headers", () => ({ headers: async () => new Headers() }));
vi.mock("next/cache", () => ({ revalidatePath: () => {} }));
vi.mock("@/lib/supabase/admin", () => ({
  createAdminClient: () => ({
    from: (table: string) => ({
      upsert: async (values: Record<string, unknown>, options: unknown) => {
        upserts.push({ tabela: table, valores: values, opcoes: options });
        return { error: null };
      },
    }),
  }),
}));

import { updateCapturaDeUtm } from "@/app/actions/settings/updateCapturaDeUtm";

const ENTRY = {
  whatsapp_e164: "+5511999999999",
  message_template: "Olá! Vim pelo site. [ref:{token}]",
  enabled: true,
};

beforeEach(() => {
  role = "admin";
  mfaDevendo = false;
  userLogged = true;
  upserts.length = 0;
  auditorias.length = 0;
});

describe("updateCapturaDeUtm", () => {
  it("configure Google capture with session organization", async () => {
    expect(await updateCapturaDeUtm({ ...ENTRY, plataforma: "google_ads" })).toEqual({
      ok: true,
    });
    expect(upserts[0]?.tabela).toBe("google_ads_landing_pages");
    expect(upserts[0]?.valores.organization_id).toBe(ORG);
  });

  it("records the configuration and records who changed the number", async () => {
    const result = await updateCapturaDeUtm(ENTRY);

    expect(result).toEqual({ ok: true });
    expect(upserts).toHaveLength(1);
    expect(upserts[0]?.tabela).toBe("meta_ads_landing_pages");
    expect(upserts[0]?.valores.organization_id).toBe(ORG);
    expect(upserts[0]?.valores.whatsapp_e164).toBe("+5511999999999");


    expect(upserts[0]?.opcoes).toEqual({ onConflict: "organization_id" });
    expect(auditorias[0]?.action).toBe("captura_de_utm.updated");
  });

  it("text without the code field is rejected BEFORE writing", async () => {
    const result = await updateCapturaDeUtm({
      ...ENTRY,
      message_template: "Hi! I came from the site.",
    });

    expect(result.ok).toBe(false);
    expect(result.ok === false && result.error).toBe("validation_failed");
    expect(upserts).toHaveLength(0);
  });

  it("number not in international format is refused", async () => {
    const result = await updateCapturaDeUtm({ ...ENTRY, whatsapp_e164: "11 9999-9999" });

    expect(result.ok).toBe(false);
    expect(upserts).toHaveLength(0);
  });

  it("Brazilian cell phone without country code is refused, does not become a US number", async () => {
    const result = await updateCapturaDeUtm({ ...ENTRY, whatsapp_e164: "11 99999-9999" });

    expect(result.ok).toBe(false);
    expect(result.ok === false && result.error).toBe("validation_failed");
    expect(upserts).toHaveLength(0);
  });

  it("automatic `+` only starts at twelve digits", async () => {
    const result = await updateCapturaDeUtm({ ...ENTRY, whatsapp_e164: "551199999999" });

    expect(result).toEqual({ ok: true });
    expect(upserts[0]?.valores.whatsapp_e164).toBe("+551199999999");
  });

  it("number entered without `+` is normalized, not rejected", async () => {


    const result = await updateCapturaDeUtm({ ...ENTRY, whatsapp_e164: "5511988887777" });

    expect(result).toEqual({ ok: true });
    expect(upserts[0]?.valores.whatsapp_e164).toBe("+5511988887777");
  });

  it("below admin does not change the address", async () => {
    role = "manager";

    const result = await updateCapturaDeUtm(ENTRY);

    expect(result.ok === false && result.error).toBe("forbidden_role");
    expect(upserts).toHaveLength(0);
  });

  it("MFA in debt does not change address", async () => {
    mfaDevendo = true;

    const result = await updateCapturaDeUtm(ENTRY);

    expect(result.ok === false && result.error).toBe("mfa_required");
    expect(upserts).toHaveLength(0);
  });

  it("without a session, it doesn't even reach the bank", async () => {
    userLogged = false;

    const result = await updateCapturaDeUtm(ENTRY);

    expect(result.ok === false && result.error).toBe("unauthenticated");
    expect(upserts).toHaveLength(0);
  });
});
