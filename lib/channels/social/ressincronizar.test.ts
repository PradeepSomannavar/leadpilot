import { beforeEach, expect, it, vi } from "vitest";

const h = vi.hoisted(() => ({ fetch: vi.fn() }));
vi.mock("@/lib/webhooks/secrets", () => ({
  decryptWebhookSecret: async () => "provider-key",
  encryptWebhookSecret: async () => "enc",
}));
vi.mock("@/lib/channels/health", () => ({ resolveRemovedConnectionHealth: vi.fn() }));
vi.mock("@/lib/logger", () => ({ logger: { warn: vi.fn(), info: vi.fn(), error: vi.fn() } }));
vi.mock("../zernio/credentials", () => ({ zernioBaseUrl: () => "https://zernio.test" }));


import { resynchronizeSocialSubscription } from "./store";

const ORG = "org-1";
const ACCOUNT = "a".repeat(24);
const TOKEN = "b".repeat(48);
const PATH = `/api/v1/webhooks/channel/${TOKEN}`;
const SOURCE_CURRENT = "https://novo.exemplo.com";
const SOURCE_OLD = "https://antigo.exemplo.com";

type Update = { patch: Record<string, unknown>; filters: Record<string, unknown> };
function fakeDb(channels: Record<string, unknown>[], token: string = TOKEN) {
  const updates: Update[] = [];
  const db = {
    from(table: string) {
      const filters: Record<string, unknown> = {};
      let patch: Record<string, unknown> | null = null;
      let fields = "";
      const q = {
        select: (c?: string) => ((fields = c ?? ""), q),
        update: (p: Record<string, unknown>) => ((patch = p), q),
        eq: (k: string, v: unknown) => ((filters[k] = v), q),
        is: (k: string, v: unknown) => ((filters[k] = v), q),
        maybeSingle: async () => {
          if (table === "channel_integrations")
            return { data: { profile_id: "p", credential_encrypted: "x" }, error: null };
          if (fields === "webhook_path_token")
            return { data: { webhook_path_token: token }, error: null };
          return { data: null, error: null };
        },
        then: (resolve: (r: unknown) => void) => {
          if (patch) {
            updates.push({ patch, filters: { ...filters } });
            resolve({ data: null, error: null });
            return;
          }
          resolve({ data: table === "channel_sessions" ? channels : null, error: null });
        },
      };
      return q;
    },
  };
  return { db: db as never, updates };
}

const channel = {
  id: "ch-1",
  zernio_account_id: ACCOUNT,
  display_name: "Instagram · brand",
  status: "WORKING",
  metadata: { social_webhook_id: "wh-1" },
  updated_at: "2026-10-05T00:00:00Z",
};

type Subscription = { _id: string; url: string; isActive: boolean };
function provider(
  subscriptions: Subscription[],
  status: Record<string, number> = {},
  { ignoraOCorpoDoPut: ignoresPutBody = false, ignoraIsActive: ignoresIsActive = false } = {},
) {
  h.fetch.mockImplementation(async (url: string, init: RequestInit) => {
    const key = `${init.method} ${String(url).replace("https://zernio.test/v1/", "")}`;
    if (status[key]) return new Response("{}", { status: status[key] });
    if (key === "GET webhooks/settings")
      return new Response(JSON.stringify({ webhooks: subscriptions }));
    if (key === "PUT webhooks/settings" && !ignoresPutBody) {
      const bodyLocal = JSON.parse(init.body as string) as Partial<Subscription> & { webhookId: string };
      const target = subscriptions.find((w) => w._id === bodyLocal.webhookId);
      if (target && bodyLocal.url !== undefined) target.url = bodyLocal.url;
      if (target && bodyLocal.isActive !== undefined && !ignoresIsActive) target.isActive = bodyLocal.isActive;
    }
    return new Response("{}", { status: 200 });
  });
}

const puts = () =>
  h.fetch.mock.calls
    .filter(([, init]) => (init as RequestInit).method === "PUT")
    .map(([url, init]) => ({
      url: String(url).replace("https://zernio.test/v1/", ""),
      body: JSON.parse((init as RequestInit).body as string) as Record<string, unknown>,
    }));

beforeEach(() => {
  vi.clearAllMocks();
  vi.stubGlobal("fetch", h.fetch);
});

it("An old origin rewrites the URL using the current origin and preserves the path without touching the channel", async () => {
  provider([{ _id: "wh-1", url: `${SOURCE_OLD}${PATH}`, isActive: true }]);
  const { db, updates } = fakeDb([channel]);

  const result = await resynchronizeSocialSubscription(db, ORG, ACCOUNT, SOURCE_CURRENT);

  expect(result).toEqual({ channel_id: "ch-1", resynced: true });
  expect(puts()).toEqual([
    {
      url: "webhooks/settings",
      body: { webhookId: "wh-1", url: `${SOURCE_CURRENT}${PATH}`, isActive: true },
    },
  ]);
  expect(updates).toHaveLength(0);
});

it("An already-current origin is a no-op without provider PUT", async () => {
  provider([{ _id: "wh-1", url: `${SOURCE_CURRENT}${PATH}`, isActive: true }]);
  const { db, updates } = fakeDb([channel]);

  const resultLocal = await resynchronizeSocialSubscription(db, ORG, ACCOUNT, SOURCE_CURRENT);

  expect(resultLocal).toEqual({ channel_id: "ch-1", resynced: false });
  expect(puts()).toEqual([]);
  expect(updates).toHaveLength(0);
});

it("A subscription for ANOTHER token does not match and rejects without PUT", async () => {
  provider([
    {
      _id: "wh-outro",
      url: `${SOURCE_OLD}/api/v1/webhooks/channel/${"c".repeat(48)}`,
      isActive: true,
    },
  ]);
  const { db } = fakeDb([channel]);

  await expect(resynchronizeSocialSubscription(db, ORG, ACCOUNT, SOURCE_CURRENT)).rejects.toThrow(
    "There's no webhook subscription to resync.",
  );
  expect(puts()).toEqual([]);
});
it("Provider PUT outage throws so the caller decides", async () => {
  provider([{ _id: "wh-1", url: `${SOURCE_OLD}${PATH}`, isActive: true }], {
    "PUT webhooks/settings": 500,
  });
  const { db } = fakeDb([channel]);

  await expect(resynchronizeSocialSubscription(db, ORG, ACCOUNT, SOURCE_CURRENT)).rejects.toThrow(
    "The provider didn't complete the operation (HTTP 500).",
  );
});

it("Provider 200 ignoring the PUT body does not declare success", async () => {
  provider(
    [{ _id: "wh-1", url: `${SOURCE_OLD}${PATH}`, isActive: true }],
    {},
    { ignoraOCorpoDoPut: true },
  );
  const { db } = fakeDb([channel]);

  await expect(resynchronizeSocialSubscription(db, ORG, ACCOUNT, SOURCE_CURRENT)).rejects.toThrow(
    "The provider didn't confirm the new webhook address.",
  );
});

it("A DISABLED subscription on the old domain is reenabled and verified by rereading", async () => {
  const subscriptionsLocal = [{ _id: "wh-1", url: `${SOURCE_OLD}${PATH}`, isActive: false }];
  provider(subscriptionsLocal);
  const { db } = fakeDb([channel]);

  const resultLocal2 = await resynchronizeSocialSubscription(db, ORG, ACCOUNT, SOURCE_CURRENT);

  expect(resultLocal2).toEqual({ channel_id: "ch-1", resynced: true });
  expect(subscriptionsLocal[0]).toEqual({ _id: "wh-1", url: `${SOURCE_CURRENT}${PATH}`, isActive: true });
});

it("A provider changing the URL but leaving the subscription disabled does not declare success", async () => {
  provider(
    [{ _id: "wh-1", url: `${SOURCE_OLD}${PATH}`, isActive: false }],
    {},
    { ignoraIsActive: true },
  );
  const { db } = fakeDb([channel]);

  await expect(resynchronizeSocialSubscription(db, ORG, ACCOUNT, SOURCE_CURRENT)).rejects.toThrow(
    "The provider didn't confirm the new webhook address.",
  );
});

it("Already disabled on the current origin rejects with connect wording without PUT", async () => {
  provider([{ _id: "wh-1", url: `${SOURCE_CURRENT}${PATH}`, isActive: false }]);
  const { db } = fakeDb([channel]);

  await expect(resynchronizeSocialSubscription(db, ORG, ACCOUNT, SOURCE_CURRENT)).rejects.toThrow(
    "The webhook was deactivated by the provider. Reactivate it after fixing the failure.",
  );
  expect(puts()).toEqual([]);
});
