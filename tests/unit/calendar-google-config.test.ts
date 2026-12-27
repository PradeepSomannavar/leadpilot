import { afterEach, beforeEach, describe, expect, it, vi } from "vitest";

const ORIGINAL = { ...process.env };



vi.mock("@/lib/supabase/admin", () => ({
  createAdminClient: () => ({
    from: () => ({
      select: () => ({
        eq: () => ({
          maybeSingle: async () => ({ data: null, error: null }),
        }),
      }),
    }),
  }),
}));

vi.mock("@/lib/webhooks/secrets", () => ({
  decryptWebhookSecret: async () => null,
}));

async function importWithEnv(vars: Record<string, string>) {
  vi.resetModules();
  for (const [k, v] of Object.entries(vars)) process.env[k] = v;
  return import("@/lib/calendar/google/config");
}

beforeEach(() => {
  process.env.GOOGLE_CALENDAR_CLIENT_ID = "";
  process.env.GOOGLE_CALENDAR_CLIENT_SECRET = "";
});

afterEach(() => {
  process.env = { ...ORIGINAL };
  vi.resetModules();
});

const COMPLETE = {
  GOOGLE_CALENDAR_CLIENT_ID: "123.apps.googleusercontent.com",
  GOOGLE_CALENDAR_CLIENT_SECRET: "GOCSPX-segredo",
  NEXT_PUBLIC_APP_URL: "https://crm.exemplo",
};

describe("configuracaoDoAmbiente", () => {
  it("returns the configuration when the installation has an OAuth app", async () => {
    const { environmentConfig: configurationOfEnvironment } = await importWithEnv(COMPLETE);
    expect(configurationOfEnvironment()).toEqual({
      clientId: "123.apps.googleusercontent.com",
      clientSecret: "GOCSPX-segredo",
      redirectUri: "https://crm.exemplo/api/v1/agenda/google/callback",
    });
  });

  it("returns `null` — and DOES NOT launch — when key is missing", async () => {


    const { environmentConfig: configurationOfEnvironment } = await importWithEnv({
      ...COMPLETE,
      GOOGLE_CALENDAR_CLIENT_SECRET: "",
    });
    expect(() => configurationOfEnvironment()).not.toThrow();
    expect(configurationOfEnvironment()).toBeNull();
  });

  it("the empty public URL doesn't even load the module — the guarantee is from env.ts, don't save it from here", async () => {
    vi.resetModules();
    process.env.NEXT_PUBLIC_APP_URL = "";
    await expect(import("@/lib/env")).rejects.toThrow(/Invalid environment variables/);
  });

  it("white space does not count as configured", async () => {


    const { environmentConfig: configurationOfEnvironment } = await importWithEnv({ ...COMPLETE, GOOGLE_CALENDAR_CLIENT_ID: "   " });
    expect(configurationOfEnvironment()).toBeNull();
  });
});

describe("enderecoDeRetorno", () => {
  it("it is just ONE source, and consent and code exchange use it", async () => {
    const { returnUrl: addressOfReturn, environmentConfig: configurationOfEnvironment } = await importWithEnv(COMPLETE);
    expect(configurationOfEnvironment()?.redirectUri).toBe(addressOfReturn());
  });

  it("does not produce double slash or trailing slash", async () => {
    const { returnUrl: addressOfReturn } = await importWithEnv(COMPLETE);
    expect(addressOfReturn("https://crm.exemplo/")).toBe("https://crm.exemplo/api/v1/agenda/google/callback");
    expect(addressOfReturn("https://crm.exemplo///")).toBe("https://crm.exemplo/api/v1/agenda/google/callback");
    expect(addressOfReturn("https://crm.exemplo")).toBe("https://crm.exemplo/api/v1/agenda/google/callback");
  });

  it("accept browser localhost origin in local development", async () => {
    const { returnUrl: addressOfReturn, localBrowserOrigin: originLocalOfBrowser } = await importWithEnv({
      ...COMPLETE,
      NEXT_PUBLIC_APP_URL: "http://192.168.0.21:3001",
    });
    const origin = originLocalOfBrowser("http://localhost:3001");
    expect(origin).toBe("http://localhost:3001");
    expect(addressOfReturn(origin ?? undefined)).toBe("http://localhost:3001/api/v1/agenda/google/callback");
  });

  it("does not let external host replace the canonical URL", async () => {
    const { localBrowserOrigin: originLocalOfBrowser } = await importWithEnv(COMPLETE);
    expect(originLocalOfBrowser("https://nao-confiavel.exemplo")).toBeNull();
  });

  it("reads localhost from the real host of the request", async () => {
    const { localOriginFromHeaders: originLocalOfHeaders } = await importWithEnv(COMPLETE);
    expect(originLocalOfHeaders(new Headers({ host: "localhost:3001" }))).toBe("http://localhost:3001");
    expect(originLocalOfHeaders(new Headers({ host: "192.168.0.21:3001" }))).toBeNull();
  });
});

describe("faltaParaConectarOGoogle", () => {
  it("tells what is missing by the NAME, instead of just disabling the button", async () => {


    const { missingGoogleConnectionRequirements: missingToConnectGoogle } = await importWithEnv({
      ...COMPLETE,
      GOOGLE_CALENDAR_CLIENT_ID: "",
      GOOGLE_CALENDAR_CLIENT_SECRET: "",
    });
    expect(await missingToConnectGoogle()).toEqual([
      "GOOGLE_CALENDAR_CLIENT_ID",
      "GOOGLE_CALENDAR_CLIENT_SECRET",
    ]);
  });

  it("nothing is missing when everything is there", async () => {
    const { missingGoogleConnectionRequirements: missingToConnectGoogle } = await importWithEnv(COMPLETE);
    expect(await missingToConnectGoogle()).toEqual([]);
  });
});
