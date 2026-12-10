import { beforeEach, expect, it, vi } from "vitest";

const h = vi.hoisted(() => ({ fetch: vi.fn(), warn: vi.fn() }));
vi.mock("@/lib/webhooks/secrets", () => ({
  decryptWebhookSecret: async () => "provider-key",
  encryptWebhookSecret: async () => "enc",
}));
vi.mock("@/lib/channels/health", () => ({ resolveRemovedConnectionHealth: vi.fn() }));
vi.mock("@/lib/logger", () => ({ logger: { warn: h.warn, info: vi.fn(), error: vi.fn() } }));
vi.mock("../zernio/credentials", () => ({ zernioBaseUrl: () => "https://zernio.test" }));

import { deleteSocialSubscription } from "./store";

const ORG = "org-1";
const CHANNEL = "ch-1";
const TOKEN = "tok-123";

interface DbOpts {
  integracao?: boolean;
  metadata?: Record<string, unknown>;
}

function fakeDb(opts: DbOpts = {}) {
  const { integracao: integration = true, metadata = {} } = opts;
  const db = {
    from(table: string) {
      let cols = "";
      const q = {
        select: (c?: string) => ((cols = c ?? ""), q),
        eq: () => q,
        is: () => q,
        maybeSingle: async () => {
          if (table === "channel_integrations")
            return integration
              ? { data: { profile_id: "p", credential_encrypted: "x" }, error: null }
              : { data: null, error: null };
          if (cols.includes("metadata")) return { data: { metadata }, error: null };
          if (cols.includes("webhook_path_token"))
            return { data: { webhook_path_token: TOKEN }, error: null };
          return { data: null, error: null };
        },
      };
      return q;
    },
  };
  return db as never;
}

function provider(responses: Record<string, number>, webhooks: Array<{ _id: string; url: string }> = []) {
  h.fetch.mockImplementation(async (url: string, init: RequestInit) => {
    const key = `${init.method} ${String(url).replace("https://zernio.test/v1/", "")}`;
    if (key === "GET webhooks/settings")
      return new Response(JSON.stringify({ webhooks }), { status: responses[key] ?? 200 });
    return new Response("{}", { status: responses[key] ?? 200 });
  });
}

const deletes = () =>
  h.fetch.mock.calls
    .filter(([, init]) => (init as RequestInit).method === "DELETE")
    .map(([url]) => String(url).replace("https://zernio.test/v1/", ""));

beforeEach(() => {
  vi.clearAllMocks();
  vi.stubGlobal("fetch", h.fetch);
});

it("Deletes through the stored ID without listing", async () => {
  provider({});
  const result = await deleteSocialSubscription(
    fakeDb({ metadata: { social_webhook_id: "wh-1" } }),
    ORG,
    CHANNEL,
  );
  expect(result).toBe("apagada");
  expect(deletes()).toEqual(["webhooks/settings?webhookId=wh-1"]);
});

it("Without a stored ID, reconciles through the still-valid token URL", async () => {
  provider({}, [{ _id: "wh-9", url: `https://app.exemplo/api/v1/webhooks/channel/${TOKEN}` }]);
  const resultLocal = await deleteSocialSubscription(fakeDb({ metadata: {} }), ORG, CHANNEL);
  expect(resultLocal).toBe("apagada");
  expect(deletes()).toEqual(["webhooks/settings?webhookId=wh-9"]);
});

it("Without an ID or listed subscription, converges without DELETE", async () => {
  provider({}, [{ _id: "wh-9", url: "https://app.exemplo/api/v1/webhooks/channel/outro-token" }]);
  const resultLocal2 = await deleteSocialSubscription(fakeDb({ metadata: {} }), ORG, CHANNEL);
  expect(resultLocal2).toBe("apagada");
  expect(deletes()).toEqual([]);
});

it("An unavailable provider throws so the caller decides", async () => {
  provider({ "DELETE webhooks/settings?webhookId=wh-1": 500 });
  await expect(
    deleteSocialSubscription(fakeDb({ metadata: { social_webhook_id: "wh-1" } }), ORG, CHANNEL),
  ).rejects.toThrow("The provider didn't complete the operation (HTTP 500).");
});

it("Without integration after unlinking, returns sem_integracao without provider calls", async () => {
  provider({});
  const resultLocal3 = await deleteSocialSubscription(
    fakeDb({ integracao: false, metadata: { social_webhook_id: "wh-1" } }),
    ORG,
    CHANNEL,
  );
  expect(resultLocal3).toBe("sem_integracao");
  expect(h.fetch).not.toHaveBeenCalled();
});
