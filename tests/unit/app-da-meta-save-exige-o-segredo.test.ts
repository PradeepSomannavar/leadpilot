import { beforeEach, describe, expect, it, vi } from "vitest";

const USER = "11111111-1111-4111-8111-111111111111";
const SECRET = "0123456789abcdef0123456789abcdef";

let row: { app_secret_encrypted: string | null; verify_token_encrypted: string | null } | null = null;

let errorOfReading: { code: string; message: string } | null = null;
const recordings: Record<string, unknown>[] = [];

vi.mock("@/lib/auth/requirePlatformAdmin", () => ({
  requirePlatformAdminEscrita: async () => ({ user: { id: USER } }),
}));

vi.mock("next/headers", () => ({ headers: async () => new Headers() }));

vi.mock("@/lib/supabase/admin", () => ({
  createAdminClient: () => ({
    from: (table: string) => {
      if (table !== "platform_meta_app") throw new Error(`tabela inesperada: ${table}`);
      return {
        select: () => ({
          eq: () => ({
            maybeSingle: async () => (errorOfReading ? { data: null, error: errorOfReading } : { data: row, error: null }),
          }),
        }),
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

const audit = vi.fn(async (event: { metadata?: Record<string, unknown> }) => undefined);
vi.mock("@/lib/audit", () => ({ audit: (eventLocal: { metadata?: Record<string, unknown> }) => audit(eventLocal) }));

beforeEach(() => {
  row = null;
  errorOfReading = null;
  recordings.length = 0;
  audit.mockClear();
});

async function actions() {
  return import("@/app/actions/settings/updateMetaApp");
}

describe("updateMetaApp — the first save", () => {
  it("⭐ without the secret key it is refused, and nothing is recorded nor returned", async () => {
    const { updateMetaApp: updateGoalApp } = await actions();

    const r = await updateGoalApp({});

    expect(r).toEqual({ ok: false, error: "app_secret_obrigatorio" });


    expect(recordings).toEqual([]);
    expect(audit).not.toHaveBeenCalled();
  });

  it("with the key, records both encryptions and returns the token once", async () => {
    const { updateMetaApp: updateGoalApp } = await actions();

    const r = await updateGoalApp({ app_secret: SECRET });

    expect(r.ok).toBe(true);
    const token = r.ok ? r.verifyToken : undefined;


    expect(token).toMatch(/^[A-Za-z0-9_-]{43}$/);
    expect(recordings).toHaveLength(1);
    expect(recordings[0]).toMatchObject({
      id: 1,
      app_secret_encrypted: `cifra(${SECRET})`,
      verify_token_encrypted: `cifra(${token})`,
    });

    const trail = JSON.stringify(audit.mock.calls);
    expect(trail).not.toContain(SECRET);
    expect(trail).not.toContain(token);
  });
});

describe("updateMetaApp — with the app already configured", () => {
  beforeEach(() => {
    row = { app_secret_encrypted: "cifra(antiga)", verify_token_encrypted: "cifra(token-antigo)" };
  });

  it("changing the key does NOT return the token again, nor does it rewrite it", async () => {
    const { updateMetaApp: updateGoalApp } = await actions();

    const r = await updateGoalApp({ app_secret: SECRET });

    expect(r).toEqual({ ok: true });
    expect(recordings[0]).not.toHaveProperty("verify_token_encrypted");
  });

  it("saving without typing anything does not record a change track that did not occur", async () => {
    const { updateMetaApp: updateGoalApp } = await actions();

    expect(await updateGoalApp({})).toEqual({ ok: false, error: "nada_para_salvar" });
    expect(recordings).toEqual([]);
  });

  it("engraved key without token (hand patched line) completes the pair without asking for the key again", async () => {
    row = { app_secret_encrypted: "cifra(antiga)", verify_token_encrypted: null };
    const { updateMetaApp: updateGoalApp } = await actions();

    const r = await updateGoalApp({});

    expect(r.ok && r.verifyToken).toMatch(/^[A-Za-z0-9_-]{43}$/);
  });
});

describe("rotacionarVerifyTokenDaMeta", () => {
  it("⭐ without a recorded key it is refused — the new token would not be valid", async () => {
    row = { app_secret_encrypted: null, verify_token_encrypted: "cifra(token-antigo)" };
    const { rotacionarVerifyTokenDaMeta: rotacionarVerifyTokenOfGoal } = await actions();

    expect(await rotacionarVerifyTokenOfGoal()).toEqual({ ok: false, error: "app_secret_obrigatorio" });
    expect(recordings).toEqual([]);
  });

  it("with the app configured, it returns a NEW token and the trail does not load the value", async () => {
    row = { app_secret_encrypted: "cifra(antiga)", verify_token_encrypted: "cifra(token-antigo)" };
    const { rotacionarVerifyTokenDaMeta: rotacionarVerifyTokenOfGoal } = await actions();

    const r = await rotacionarVerifyTokenOfGoal();

    const token = r.ok ? r.verifyToken : undefined;
    expect(token).toMatch(/^[A-Za-z0-9_-]{43}$/);
    expect(recordings[0]).toMatchObject({ verify_token_encrypted: `cifra(${token})` });
    expect(recordings[0]).not.toHaveProperty("app_secret_encrypted");
    expect(JSON.stringify(audit.mock.calls)).not.toContain(token);
  });
});

describe("reading what is recorded failed", () => {
  const FAILURE = { code: "57014", message: "canceling statement due to statement timeout" };

  it("🔒 saving a new key is REFUSED — it does not generate a token on top of what is already in the Meta panel", async () => {
    errorOfReading = FAILURE;
    const { updateMetaApp: updateGoalApp } = await actions();

    const r = await updateGoalApp({ app_secret: SECRET });

    expect(r).toMatchObject({ ok: false, error: "leitura_do_app_falhou" });
    expect(recordings, "a falha de leitura virou 'nunca configurado' e a action gravou mesmo assim").toEqual([]);
    expect(audit).not.toHaveBeenCalled();
  });

  it("🔒 the rotation is REFUSED with the right reason — it does not send those who have already registered the key to register", async () => {
    errorOfReading = FAILURE;
    const { rotacionarVerifyTokenDaMeta: rotacionarVerifyTokenOfGoal } = await actions();

    expect(await rotacionarVerifyTokenOfGoal()).toMatchObject({ ok: false, error: "leitura_do_app_falhou" });
    expect(recordings).toEqual([]);
  });
});
