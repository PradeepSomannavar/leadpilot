import { beforeEach, describe, expect, it, vi } from "vitest";

const USER = "22222222-2222-4222-8222-222222222222";
const SECRET_LIMPO = "GOCSPX-abcdEFGH1234_ijklMNOP5678-qrs";
const SECRET_PASTED_JSON = 'GOCSPX-abcdEFGH1234_ijklMNOP5678-qrs","redirect_uris';
const CLIENT_ID = "399470356836-r0kgrpnv5vutp8fsq263sa4kcafv9b4m.apps.googleusercontent.com";

const recordings: Record<string, unknown>[] = [];

vi.mock("@/lib/auth/escritaDeAdminOuRecusa", () => ({
  requireAdminWriteOrReject: async () => ({ ok: true, ctx: { user: { id: USER } } }),
}));

vi.mock("@/lib/calendar/google/config", () => ({
  invalidateGoogleCredential: () => {},
}));

vi.mock("next/headers", () => ({ headers: async () => new Headers() }));

vi.mock("@/lib/supabase/admin", () => ({
  createAdminClient: () => ({
    from: (table: string) => {
      if (table !== "platform_google_oauth") throw new Error(`tabela inesperada: ${table}`);
      return {
        upsert: async (values: Record<string, unknown>) => {
          recordings.push(values);
          return { error: null };
        },
      };
    },
  }),
}));

vi.mock("@/lib/webhooks/secrets", () => ({
  encryptWebhookSecret: async (admin: unknown, value: string) => `cifra(${value})`,
}));

const audit = vi.fn(async (event: unknown) => undefined);
vi.mock("@/lib/audit", () => ({ audit: (eventLocal: unknown) => audit(eventLocal) }));

beforeEach(() => {
  recordings.length = 0;
  audit.mockClear();
});

async function action() {
  return (await import("@/app/actions/settings/updateGoogleOAuth")).updateGoogleOAuth;
}

describe("updateGoogleOAuth — formato do client secret", () => {
  it("⭐ rejects the secret pasted together with the JSON, with a phrase that says what to do, and does not record", async () => {
    const updateGoogleAuth = await action();

    const r = await updateGoogleAuth({ client_id: CLIENT_ID, client_secret: SECRET_PASTED_JSON });

    expect(r.ok).toBe(false);


    expect(r.ok === false && r.error).toMatch(/GOCSPX-/);
    expect(r.ok === false && r.error).not.toBe("invalid_input");
    expect(recordings, "a colagem com aspa/vírgula não pode chegar ao banco").toEqual([]);
    expect(audit).not.toHaveBeenCalled();
  });

  it("accepts a clean secret, writes it encrypted and audits what has changed", async () => {
    const updateGoogleAuth = await action();

    const r = await updateGoogleAuth({ client_id: CLIENT_ID, client_secret: SECRET_LIMPO });

    expect(r).toEqual({ ok: true });
    expect(recordings).toHaveLength(1);
    expect(recordings[0]).toMatchObject({
      id: 1,
      client_id: CLIENT_ID,
      client_secret_encrypted: `cifra(${SECRET_LIMPO})`,
    });

    expect(JSON.stringify(audit.mock.calls)).not.toContain(SECRET_LIMPO);
  });

  it("saving only the client id (without secret) is still valid — correct the id without retyping the key", async () => {
    const updateGoogleAuth = await action();

    const r = await updateGoogleAuth({ client_id: CLIENT_ID });

    expect(r).toEqual({ ok: true });
    expect(recordings[0]).not.toHaveProperty("client_secret_encrypted");
  });
});
