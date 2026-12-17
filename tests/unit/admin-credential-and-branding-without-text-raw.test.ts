import { beforeEach, describe, expect, it, vi } from "vitest";

const USER = "22222222-2222-4222-8222-222222222222";
const CLIENT_ID = "399470356836-r0kgrpnv5vutp8fsq263sa4kcafv9b4m.apps.googleusercontent.com";
const SECRET = "GOCSPX-abcdEFGH1234_ijklMNOP5678-qrs";


const ERROR_OF_COLOR = {
  code: "23514",
  message:
    'new row for relation "platform_branding" violates check constraint "platform_branding_accent_hex"',
  details: 'Failing row contains (1, "Webtecnica", null, #FFF).',
  hint: null,
};


const ERROR_OF_PERMISSION = {
  code: "42501",
  message: 'permission denied for table "platform_google_oauth"',
  details: null,
  hint: null,
};

const h = vi.hoisted(() => ({
  erro: null as { code: string; message: string; details?: string | null; hint?: string | null } | null,
  gravacoes: [] as Record<string, unknown>[],
}));

vi.mock("next/headers", () => ({ headers: async () => new Headers() }));
vi.mock("next/cache", () => ({ revalidatePath: () => undefined }));

vi.mock("@/lib/audit", () => ({ audit: vi.fn(async () => undefined) }));

vi.mock("@/lib/auth/adminOuRejectionWrite", () => ({
  requireAdminWriteOrReject: async () => ({
    ok: true,
    ctx: { user: { id: USER }, platformAdmin: { scope: "full" } },
  }),
}));

vi.mock("@/lib/supabase/admin", () => ({
  createAdminClient: () => ({
    from: () => ({
      upsert: async (values: Record<string, unknown>) => {
        h.gravacoes.push(values);
        return { error: h.erro };
      },
      select: () => ({
        eq: () => ({
          maybeSingle: async () => ({
            data: { app_secret_encrypted: "cifrado", verify_token_encrypted: "cifrado" },
            error: null,
          }),
        }),
      }),
    }),
  }),
}));

vi.mock("@/lib/webhooks/secrets", () => ({
  encryptWebhookSecret: async (admin: unknown, value: string) => `cifra(${value})`,
}));
vi.mock("@/lib/calendar/google/config", () => ({ invalidateGoogleCredential: () => undefined }));
vi.mock("@/lib/channels/meta/app", () => ({ invalidateMetaApp: () => undefined }));
vi.mock("@/lib/branding/installation", () => ({ invalidateInstallationBranding: () => undefined }));


const VAZAMENTOS = ["error.message", "constraint", "relation", "violates"];

function withoutLeak(result: { ok: boolean; error?: string }, error: typeof h.erro) {
  const serializado = JSON.stringify(result);
  for (const prohibited of VAZAMENTOS) expect(serializado.toLowerCase()).not.toContain(prohibited);
  if (error) {
    expect(serializado).not.toContain(error.message);
    expect(serializado).not.toContain("platform_branding");
    expect(serializado).not.toContain("platform_google_oauth");
  }
}

beforeEach(() => {
  h.erro = null;
  h.gravacoes.length = 0;
  vi.spyOn(console, "error").mockImplementation(() => undefined);
});

describe("updateBranding — the raw remains in the log, the color has its own phrase", () => {
  const ENTRY = {
    app_name: "Webtecnica",
    logo_url: null,
    accent_hex: "#1a2b3c",
    accent_dark_hex: null,
    show_powered_by: false,
  };

  it("⭐ color refusal: toast with the COLOR phrase, without constraint/relation/violates, and with raw in the log", async () => {
    h.erro = ERROR_OF_COLOR;

    const { updateBranding } = await import("@/app/actions/settings/updateBranding");
    const r = await updateBranding(ENTRY);

    expect(r.ok).toBe(false);
    if (r.ok) throw new Error("esperava recusa");
    expect(r.error).toBe(
      "The brand color must be a six-digit hexadecimal, like #1a2b3c.",
    );
    withoutLeak(r, ERROR_OF_COLOR);

    const log = vi.mocked(console.error).mock.calls.map((c) => String(c[0])).join("\n");
    expect(log).toContain("platform_branding_accent_hex");
    expect(log).toContain('"code":"23514"');
  });

  it("unknown error falls into the generic — never in the server text", async () => {
    h.erro = { code: "XX000", message: 'relation "platform_branding" is locked' };

    const { updateBranding } = await import("@/app/actions/settings/updateBranding");
    const r = await updateBranding(ENTRY);

    expect(r.ok).toBe(false);
    if (r.ok) throw new Error("esperava recusa");
    expect(r.error).toBe("Couldn't save. Try again.");
    withoutLeak(r, h.erro);
  });

  it("the success path keeps returning `{ ok: true }`", async () => {
    const { updateBranding } = await import("@/app/actions/settings/updateBranding");
    const r = await updateBranding(ENTRY);

    expect(r).toEqual({ ok: true });
    expect(h.gravacoes).toHaveLength(1);
  });
});

describe("updateGoogleOAuth — permission denied does not name table in toast", () => {
  it("⭐ 42501 turns the permission phrase, and the raw goes to the log", async () => {
    h.erro = ERROR_OF_PERMISSION;

    const { updateGoogleOAuth: updateGoogleAuth } = await import("@/app/actions/settings/updateGoogleOAuth");
    const r = await updateGoogleAuth({ client_id: CLIENT_ID, client_secret: SECRET });

    expect(r.ok).toBe(false);
    if (r.ok) throw new Error("esperava recusa");
    expect(r.error).toBe("Your account doesn't have permission to save this setting.");
    withoutLeak(r, ERROR_OF_PERMISSION);

    const log = vi.mocked(console.error).mock.calls.map((c) => String(c[0])).join("\n");
    expect(log).toContain("platform_google_oauth");
  });

  it("the success path keeps returning `{ ok: true }`", async () => {
    const { updateGoogleOAuth: updateGoogleAuth } = await import("@/app/actions/settings/updateGoogleOAuth");
    const r = await updateGoogleAuth({ client_id: CLIENT_ID, client_secret: SECRET });

    expect(r).toEqual({ ok: true });
  });
});

describe("updateMetaApp — bank refusal does not leak table name", () => {
  it("⭐ 42501 turns the permission phrase, and the raw goes to the log", async () => {
    h.erro = {
      code: "42501",
      message: 'permission denied for table "platform_meta_app"',
      details: null,
      hint: null,
    };

    const { updateMetaApp: updateGoalApp } = await import("@/app/actions/settings/updateMetaApp");
    const r = await updateGoalApp({ app_secret: "0123456789abcdef0123456789abcdef" });

    expect(r.ok).toBe(false);
    if (r.ok) throw new Error("esperava recusa");
    expect(r.error).toBe("Your account doesn't have permission to save this setting.");
    withoutLeak(r, h.erro);
  });
});
