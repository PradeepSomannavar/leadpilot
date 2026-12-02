import { afterEach, beforeEach, describe, expect, it, vi } from "vitest";

const ORIGINAL = { ...process.env };


let rowOfDatabase: { client_id: string | null; client_secret_encrypted: string | null } | null = null;
let errorOfReading: { code: string; message: string } | null = null;

let decifrado: string | null = null;

vi.mock("@/lib/supabase/admin", () => ({
  createAdminClient: () => ({
    from: () => ({
      select: () => ({
        eq: () => ({
          abortSignal: () => ({
            maybeSingle: async () => ({ data: rowOfDatabase, error: errorOfReading }),
          }),
        }),
      }),
    }),
  }),
}));

vi.mock("@/lib/webhooks/secrets", () => ({
  decryptWebhookSecret: async () => decifrado,
}));

const IN_ENV = {
  GOOGLE_CALENDAR_CLIENT_ID: "do-env.apps.googleusercontent.com",
  GOOGLE_CALENDAR_CLIENT_SECRET: "GOCSPX-do-env",
  NEXT_PUBLIC_APP_URL: "https://crm.exemplo",
};

async function importWithEnv(vars: Record<string, string>) {
  vi.resetModules();
  for (const [k, v] of Object.entries(vars)) process.env[k] = v;
  const mod = await import("@/lib/agenda/google/config");
  mod.invalidarCredencialDoGoogle();
  return mod;
}

beforeEach(() => {
  rowOfDatabase = null;
  errorOfReading = null;
  decifrado = null;
  process.env.GOOGLE_CALENDAR_CLIENT_ID = "";
  process.env.GOOGLE_CALENDAR_CLIENT_SECRET = "";
});

afterEach(() => {
  process.env = { ...ORIGINAL };
  vi.resetModules();
});

describe("Google configuration: bank first, .env as floor", () => {
  it("what's in the BANK beats what's in the .env", () => {


    rowOfDatabase = { client_id: "do-banco.apps.googleusercontent.com", client_secret_encrypted: "\\xCIFRADO" };
    decifrado = "GOCSPX-do-banco";
    return importWithEnv(IN_ENV).then(async ({ configuracaoDoGoogle: configurationOfGoogle }) => {
      const app = await configurationOfGoogle();
      expect(app?.clientId).toBe("do-banco.apps.googleusercontent.com");
      expect(app?.clientSecret).toBe("GOCSPX-do-banco");
    });
  });

  it("without a line in the bank, .env is worth it — it’s the rollback floor", async () => {
    rowOfDatabase = null;
    const { configuracaoDoGoogle: configurationOfGoogle } = await importWithEnv(IN_ENV);
    const app = await configurationOfGoogle();
    expect(app?.clientId).toBe("do-env.apps.googleusercontent.com");
    expect(app?.clientSecret).toBe("GOCSPX-do-env");
  });

  it("non-existent table (clone without 0201) DOES NOT drop the Agenda", async () => {
    errorOfReading = { code: "42P01", message: 'relation "platform_google_oauth" does not exist' };
    const { configuracaoDoGoogle: configurationOfGoogle } = await importWithEnv(IN_ENV);
    const app = await configurationOfGoogle();
    expect(app?.clientId).toBe("do-env.apps.googleusercontent.com");
  });

  it("decrypts that failure falls to the ENTIRE .env — sources do not mix", async () => {
    rowOfDatabase = { client_id: "do-banco.apps.googleusercontent.com", client_secret_encrypted: "\\xCORROMPIDO" };
    decifrado = null;
    const { configuracaoDoGoogle: configurationOfGoogle } = await importWithEnv(IN_ENV);
    const app = await configurationOfGoogle();
    expect(app?.clientId, "misturou o client_id do banco com o segredo do .env").toBe(
      "do-env.apps.googleusercontent.com",
    );
    expect(app?.clientSecret).toBe("GOCSPX-do-env");
  });

  it("bank with client_id and NO secret does not count as configured", async () => {


    rowOfDatabase = { client_id: "so-o-id.apps.googleusercontent.com", client_secret_encrypted: null };
    const { configuracaoDoGoogle: configurationOfGoogle, googleEstaConfigurado: googleIsConfigured } = await importWithEnv({
      ...IN_ENV,
      GOOGLE_CALENDAR_CLIENT_ID: "",
      GOOGLE_CALENDAR_CLIENT_SECRET: "",
    });
    expect(await configurationOfGoogle()).toBeNull();
    expect(await googleIsConfigured()).toBe(false);
  });
});

describe("lackToConnectGoogle: only complains when BOTH fonts are empty", () => {
  it("with BANK credentials, don't tell anyone to edit the .env", async () => {
    rowOfDatabase = { client_id: "do-banco.apps.googleusercontent.com", client_secret_encrypted: "\\xCIFRADO" };
    decifrado = "GOCSPX-do-banco";
    const { faltaParaConectarOGoogle: missingToConnectGoogle } = await importWithEnv({
      NEXT_PUBLIC_APP_URL: "https://crm.exemplo",
      GOOGLE_CALENDAR_CLIENT_ID: "",
      GOOGLE_CALENDAR_CLIENT_SECRET: "",
    });
    expect(await missingToConnectGoogle()).toEqual([]);
  });

  it("without either source, says the names of the variables", async () => {
    const { faltaParaConectarOGoogle: missingToConnectGoogle } = await importWithEnv({
      NEXT_PUBLIC_APP_URL: "https://crm.exemplo",
      GOOGLE_CALENDAR_CLIENT_ID: "",
      GOOGLE_CALENDAR_CLIENT_SECRET: "",
    });
    expect(await missingToConnectGoogle()).toEqual([
      "GOOGLE_CALENDAR_CLIENT_ID",
      "GOOGLE_CALENDAR_CLIENT_SECRET",
    ]);
  });
});
