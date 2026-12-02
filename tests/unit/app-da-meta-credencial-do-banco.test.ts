import { afterEach, beforeEach, describe, expect, it, vi } from "vitest";

const ORIGINAL = { ...process.env };


let rowOfDatabase: { app_secret_encrypted: string | null; verify_token_encrypted: string | null } | null = null;
let errorOfReading: { code: string; message: string } | null = null;

let estoura: Error | null = null;

let readings = 0;

let decifrado: Record<string, string | null> = {};

vi.mock("@/lib/supabase/admin", () => ({
  createAdminClient: () => ({
    from: () => ({
      select: () => ({
        eq: () => ({
          abortSignal: () => ({
            maybeSingle: async () => {
              readings += 1;
              if (estoura) throw estoura;
              return { data: rowOfDatabase, error: errorOfReading };
            },
          }),
        }),
      }),
    }),
  }),
}));

vi.mock("@/lib/webhooks/secrets", () => ({
  decryptWebhookSecret: async (admin: unknown, encrypted: string) => decifrado[encrypted] ?? null,
}));


const IN_ENV = {
  META_APP_SECRET: "segredo-do-env",
  META_WEBHOOK_VERIFY_TOKEN: "token-do-env",
};

async function importWithEnv(vars: Record<string, string | undefined>) {
  vi.resetModules();
  for (const [k, v] of Object.entries(vars)) {
    if (v === undefined) delete process.env[k];
    else process.env[k] = v;
  }
  const mod = await import("@/lib/channels/meta/app");
  mod.invalidarAppDaMeta();
  return mod;
}


const ROW_FULL = {
  app_secret_encrypted: "\\xSEGREDO_CIFRADO",
  verify_token_encrypted: "\\xTOKEN_CIFRADO",
};

beforeEach(() => {
  rowOfDatabase = null;
  errorOfReading = null;
  estoura = null;
  readings = 0;
  decifrado = {};
  delete process.env.META_APP_SECRET;
  delete process.env.META_WEBHOOK_VERIFY_TOKEN;
});

afterEach(() => {
  process.env = { ...ORIGINAL };
  vi.resetModules();
});

describe("appDaMeta: bank first, .env as floor", () => {
  it("what's in the BANK beats what's in the .env", async () => {


    rowOfDatabase = ROW_FULL;
    decifrado = { "\\xSEGREDO_CIFRADO": "segredo-do-banco", "\\xTOKEN_CIFRADO": "token-do-banco" };

    const { appDaMeta: appOfGoal } = await importWithEnv(IN_ENV);
    const app = await appOfGoal();

    expect(app.appSecret).toBe("segredo-do-banco");
    expect(app.verifyToken).toBe("token-do-banco");
  });

  it("without a line in the bank, both .env variables apply — it’s the rollback floor", async () => {
    rowOfDatabase = null;

    const { appDaMeta: appOfGoal } = await importWithEnv(IN_ENV);
    const app = await appOfGoal();

    expect(app.appSecret).toBe("segredo-do-env");
    expect(app.verifyToken).toBe("token-do-env");
  });

  it("non-existent table (clone without 0257) DOES NOT drop the webhook", async () => {
    errorOfReading = { code: "42P01", message: 'relation "platform_meta_app" does not exist' };

    const { appDaMeta: appOfGoal } = await importWithEnv(IN_ENV);
    const app = await appOfGoal();

    expect(app.appSecret).toBe("segredo-do-env");
    expect(app.verifyToken).toBe("token-do-env");
  });

  it("reading that OVERflow does not go up — the route responds with what the .env has", async () => {
    estoura = new Error("fetch failed");

    const { appDaMeta: appOfGoal } = await importWithEnv(IN_ENV);
    await expect(appOfGoal()).resolves.toEqual({
      appSecret: "segredo-do-env",
      verifyToken: "token-do-env",
    });
  });

  it("decrypts that failure falls to the ENTIRE .env — sources do not mix", async () => {
    rowOfDatabase = ROW_FULL;
    decifrado = { "\\xSEGREDO_CIFRADO": "segredo-do-banco", "\\xTOKEN_CIFRADO": null };

    const { appDaMeta: appOfGoal } = await importWithEnv(IN_ENV);
    const app = await appOfGoal();

    expect(app.appSecret, "misturou o segredo do banco com o verify token do .env").toBe("segredo-do-env");
    expect(app.verifyToken).toBe("token-do-env");
  });

  it("Half a bank card doesn't count - the pair is only worth the whole amount", async () => {
    rowOfDatabase = { app_secret_encrypted: "\\xSEGREDO_CIFRADO", verify_token_encrypted: null };
    decifrado = { "\\xSEGREDO_CIFRADO": "segredo-do-banco" };

    const { appDaMeta: appOfGoal } = await importWithEnv(IN_ENV);
    const app = await appOfGoal();

    expect(app.appSecret).toBe("segredo-do-env");
    expect(app.verifyToken).toBe("token-do-env");
  });

  it("with nothing anywhere, BOTH fields are null — not even empty string", async () => {
    const { appDaMeta: appOfGoal } = await importWithEnv({ META_APP_SECRET: "   ", META_WEBHOOK_VERIFY_TOKEN: "" });
    expect(await appOfGoal()).toEqual({ appSecret: null, verifyToken: null });
  });
});

describe("the process memo", () => {
  it("two readings in a row DO NOT make two queries — the webhook does not pay for one trip to the bank per event", async () => {
    rowOfDatabase = ROW_FULL;
    decifrado = { "\\xSEGREDO_CIFRADO": "s", "\\xTOKEN_CIFRADO": "t" };

    const { appDaMeta: appOfGoal } = await importWithEnv(IN_ENV);
    await appOfGoal();
    await appOfGoal();

    expect(readings).toBe(1);
  });

  it("invalidarAppDaMeta() makes the next reading go to the database again", async () => {


    rowOfDatabase = ROW_FULL;
    decifrado = { "\\xSEGREDO_CIFRADO": "s", "\\xTOKEN_CIFRADO": "t" };

    const { appDaMeta: appOfGoal, invalidarAppDaMeta: invalidarAppOfGoal } = await importWithEnv(IN_ENV);
    await appOfGoal();
    invalidarAppOfGoal();
    rowOfDatabase = null;
    const app = await appOfGoal();

    expect(readings).toBe(2);
    expect(app.appSecret, "serviu credencial velha depois de invalidar").toBe("segredo-do-env");
  });
});

describe("fontsDoAppDaMeta: the same keys as .env, for those who read by variable name", () => {
  it("with the pair in the BANK, the installation CAN receive without touching the .env", async () => {
    rowOfDatabase = ROW_FULL;
    decifrado = { "\\xSEGREDO_CIFRADO": "segredo-do-banco", "\\xTOKEN_CIFRADO": "token-do-banco" };

    const { fontesDoAppDaMeta: sourcesOfAppOfGoal } = await importWithEnv({});
    expect(await sourcesOfAppOfGoal()).toEqual({
      META_APP_SECRET: "segredo-do-banco",
      META_WEBHOOK_VERIFY_TOKEN: "token-do-banco",
    });
  });

  it("without bank and without env, what is missing comes as `undefined`, not as an empty string", async () => {
    const { fontesDoAppDaMeta: sourcesOfAppOfGoal } = await importWithEnv({});
    const sources = await sourcesOfAppOfGoal();
    expect(sources.META_APP_SECRET).toBeUndefined();
    expect(sources.META_WEBHOOK_VERIFY_TOKEN).toBeUndefined();
  });
});
