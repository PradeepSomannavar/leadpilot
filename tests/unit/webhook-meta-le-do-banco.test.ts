import { createHmac } from "node:crypto";
import { afterEach, beforeEach, describe, expect, it, vi } from "vitest";

const SESSION = { id: "sess-1", organizationId: "org-1", wabaId: "2434045433735175" };
const SECRET_DATABASE = "segredo-do-banco-de-teste";
const TOKEN_DATABASE = "token-do-banco-de-teste";
const SECRET_ENV = "segredo-do-env-de-teste";
const TOKEN_DO_ENV = "token-do-env-de-teste";
const CHALLENGE = "desafio-do-handshake";
const ingeridos: unknown[] = [];


let rowDatabase: { app_secret_encrypted: string | null; verify_token_encrypted: string | null } | null = null;
let errorOfReading: { code: string; message: string } | null = null;

vi.mock("@/lib/channels/meta/session", () => ({
  metaSessionByWebhookToken: async () => SESSION,
}));

vi.mock("@/lib/channels/meta/ingest", () => ({
  ingestMetaInbound: async (_a: unknown, e: unknown) => {
    ingeridos.push(e);
    return { status: "ingested" };
  },
}));

vi.mock("@/lib/supabase/admin", () => ({
  createAdminClient: () => ({
    from: (table: string) => {
      if (table !== "platform_meta_app") {


        return { update: () => ({ eq: () => ({ eq: () => ({ eq: () => ({ eq: async () => ({}) }) }) }) }) };
      }
      return {
        select: () => ({
          eq: () => ({
            abortSignal: () => ({
              maybeSingle: async () => ({ data: rowDatabase, error: errorOfReading }),
            }),
          }),
        }),
      };
    },
  }),
}));

vi.mock("@/lib/webhooks/secrets", () => ({
  decryptWebhookSecret: async (admin: unknown, encrypted: string) => decifrado[encrypted] ?? null,
}));

let decifrado: Record<string, string | null> = {};

const ROW_FULL = {
  app_secret_encrypted: "\\xSEGREDO_CIFRADO",
  verify_token_encrypted: "\\xTOKEN_CIFRADO",
};

import { invalidarAppDaMeta } from "@/lib/channels/meta/app";
import { GET, POST } from "@/app/api/v1/webhooks/meta/[token]/route";

const ctx = { params: Promise.resolve({ token: "token-de-teste" }) } as never;


function handshake(verifyToken: string) {
  const params = new URLSearchParams({
    "hub.mode": "subscribe",
    "hub.verify_token": verifyToken,
    "hub.challenge": CHALLENGE,
  });
  return { nextUrl: { searchParams: params } } as never;
}


function delivery(secret: string) {
  const raw = JSON.stringify({
    object: "whatsapp_business_account",
    entry: [
      {
        id: SESSION.wabaId,
        changes: [
          {
            field: "messages",
            value: {
              metadata: { phone_number_id: "123" },
              messages: [{ id: "wamid.1", from: "5511999999999", type: "text", text: { body: "oi" } }],
            },
          },
        ],
      },
    ],
  });
  return {
    text: async () => raw,
    headers: new Headers({
      "x-hub-signature-256": `sha256=${createHmac("sha256", secret).update(raw, "utf8").digest("hex")}`,
    }),
  } as never;
}

beforeEach(() => {
  rowDatabase = null;
  errorOfReading = null;
  decifrado = {};
  ingeridos.length = 0;
  invalidarAppDaMeta();
  vi.stubEnv("META_APP_SECRET", "");
  vi.stubEnv("META_WEBHOOK_VERIFY_TOKEN", "");
});

afterEach(() => {
  vi.unstubAllEnvs();
  invalidarAppDaMeta();
});

describe("the handshake (GET) accepts the BANK's verify token", () => {
  it("bank token: 200 with plain text challenge", async () => {


    rowDatabase = ROW_FULL;
    decifrado = { "\\xSEGREDO_CIFRADO": SECRET_DATABASE, "\\xTOKEN_CIFRADO": TOKEN_DATABASE };

    const response = await GET(handshake(TOKEN_DATABASE), ctx);

    expect(response.status).toBe(200);
    expect(await response.text()).toBe(CHALLENGE);
  });

  it("token that is not the bank's: 403, and nothing is returned", async () => {
    rowDatabase = ROW_FULL;
    decifrado = { "\\xSEGREDO_CIFRADO": SECRET_DATABASE, "\\xTOKEN_CIFRADO": TOKEN_DATABASE };

    const response = await GET(handshake("token-de-outro-app"), ctx);

    expect(response.status).toBe(403);
  });
});

describe("delivery (POST) checks the HMAC with the BANK's App Secret", () => {
  it("signature made with the bank secret: 200 and the message is ingested", async () => {


    rowDatabase = ROW_FULL;
    decifrado = { "\\xSEGREDO_CIFRADO": SECRET_DATABASE, "\\xTOKEN_CIFRADO": TOKEN_DATABASE };

    const response = await POST(delivery(SECRET_DATABASE), ctx);

    expect(response.status).toBe(200);
    expect(ingeridos).toHaveLength(1);
  });

  it("signature made with the .env secret DOES NOT pass when the bank has theirs", async () => {


    rowDatabase = ROW_FULL;
    decifrado = { "\\xSEGREDO_CIFRADO": SECRET_DATABASE, "\\xTOKEN_CIFRADO": TOKEN_DATABASE };
    vi.stubEnv("META_APP_SECRET", SECRET_ENV);
    vi.stubEnv("META_WEBHOOK_VERIFY_TOKEN", TOKEN_DO_ENV);

    const response = await POST(delivery(SECRET_ENV), ctx);

    expect(response.status).toBe(401);
    expect(ingeridos).toHaveLength(0);
  });
});

describe("the OLD path remains intact — installation that only has .env", () => {
  it("handshake with the .env token: 200, even without the table existing", async () => {


    errorOfReading = { code: "42P01", message: 'relation "platform_meta_app" does not exist' };
    vi.stubEnv("META_WEBHOOK_VERIFY_TOKEN", TOKEN_DO_ENV);

    const response = await GET(handshake(TOKEN_DO_ENV), ctx);

    expect(response.status).toBe(200);
    expect(await response.text()).toBe(CHALLENGE);
  });

  it("delivery signed with .env secret: 200 and message is ingested", async () => {
    rowDatabase = null;
    vi.stubEnv("META_APP_SECRET", SECRET_ENV);

    const response = await POST(delivery(SECRET_ENV), ctx);

    expect(response.status).toBe(200);
    expect(ingeridos).toHaveLength(1);
  });

  it("without either source, the outcome is today: 403 in the handshake", async () => {
    const response = await GET(handshake("qualquer"), ctx);
    expect(response.status).toBe(403);
  });
});
