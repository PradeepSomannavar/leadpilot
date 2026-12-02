import { beforeEach, expect, it, vi } from "vitest";

const h = vi.hoisted(() => ({ fetch: vi.fn(), health: vi.fn(), warn: vi.fn() }));
vi.mock("@/lib/webhooks/secrets", () => ({
  decryptWebhookSecret: async () => "provider-key",
  encryptWebhookSecret: async () => "enc",
}));
vi.mock("@/lib/channels/health", () => ({ resolverSaudeDaConexaoRemovida: h.health }));
vi.mock("@/lib/logger", () => ({
  logger: { warn: h.warn, info: vi.fn(), error: vi.fn() },
}));
vi.mock("@/lib/channels/zernio/credentials", () => ({
  zernioBaseUrl: () => "https://zernio.test",
}));
import { disconnectSocialAccount } from "@/lib/channels/social/store";
import { SocialError } from "@/lib/channels/social/client";

const org = "org-1";
const account = "a".repeat(24);

const token = "b".repeat(48);
const otherToken = "c".repeat(48);

const order: string[] = [];

type Update = { patch: Record<string, unknown>; filters: Record<string, unknown> };
function fakeDb(channels: Record<string, unknown>[]) {
  const updates: Update[] = [];
  const db = {
    from(table: string) {
      const filters: Record<string, unknown> = {};
      let patch: Record<string, unknown> | null = null;
      let fields: string | null = null;
      const q = {
        select: (c: string) => ((fields = c), q),
        update: (p: Record<string, unknown>) => ((patch = p), q),
        eq: (k: string, v: unknown) => ((filters[k] = v), q),
        is: (k: string, v: unknown) => ((filters[k] = v), q),
        maybeSingle: async () => {
          if (table === "channel_integrations")
            return { data: { profile_id: "p", credential_encrypted: "x" }, error: null };
          const target = channels.find((c) => c.id === filters.id);
          return {
            data:
              fields === "webhook_path_token" && target
                ? { webhook_path_token: target.webhook_path_token }
                : null,
            error: null,
          };
        },
        then: (resolve: (r: unknown) => void) => {
          if (patch) {
            updates.push({ patch, filters: { ...filters } });
            order.push(`db:${table}.update`);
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

const channelOrphan = {
  id: "ch-orfao",
  zernio_account_id: account,
  status: "FAILED",
  webhook_path_token: token,
  metadata: {},
  updated_at: "2026-10-05T00:00:00Z",
};
type Signature = { _id: string; url: string };
function provider(signatures: Signature[], status: Record<string, number> = {}) {
  h.fetch.mockImplementation(async (url: string, init: RequestInit) => {
    const key = `${init.method} ${String(url).replace("https://zernio.test/v1/", "")}`;
    order.push(key);
    if (status[key]) return new Response("{}", { status: status[key] });
    if (key.startsWith("GET accounts"))
      return new Response(
        JSON.stringify({
          accounts: [{ _id: account, platform: "instagram", isActive: true, profileId: "p" }],
        }),
      );
    if (key.startsWith("GET webhooks/settings"))
      return new Response(JSON.stringify({ webhooks: signatures }));
    return new Response("{}", { status: status[key] ?? 200 });
  });
}
const deletes = () =>
  h.fetch.mock.calls
    .filter(([, init]) => (init as RequestInit).method === "DELETE")
    .map(([url]) => String(url).replace("https://zernio.test/v1/", ""));
const listagensOfSignature = () =>
  h.fetch.mock.calls
    .filter(
      ([url, init]) =>
        (init as RequestInit).method === "GET" && String(url).includes("webhooks/settings"),
    )
    .map(([url]) => String(url).replace("https://zernio.test/v1/", ""));

beforeEach(() => {
  vi.clearAllMocks();
  order.length = 0;
  vi.stubGlobal("fetch", h.fetch);
  h.health.mockResolvedValue("resolvido");
});

it("orphan subscription is deleted by channel URL BEFORE archiving", async () => {
  provider([

    { _id: "wh-de-outro-canal", url: `https://instalacao.example.com/api/v1/webhooks/channel/${otherToken}` },
    { _id: "wh-orfao", url: `https://instalacao.example.com/api/v1/webhooks/channel/${token}` },
  ]);
  const { db, updates } = fakeDb([channelOrphan]);

  expect(await disconnectSocialAccount(db, org, account, false)).toEqual({
    channel_id: "ch-orfao",
    account_removed: false,
    avisos_fechados: "resolvido",
  });

  expect(deletes()).toEqual(["webhooks/settings?webhookId=wh-orfao"]);


  expect(order.indexOf("DELETE webhooks/settings?webhookId=wh-orfao")).toBeLessThan(
    order.indexOf("db:channel_sessions.update"),
  );
  expect(updates).toHaveLength(1);
  expect(updates[0]?.filters).toEqual({ organization_id: org, id: "ch-orfao" });
  expect(updates[0]?.patch).toMatchObject({ status: "STOPPED", archived_at: expect.any(String) });
  expect(updates[0]?.patch.webhook_path_token).toMatch(/^[a-f0-9]{48}$/);
  expect(updates[0]?.patch.webhook_path_token).not.toBe(token);

  expect(h.health).toHaveBeenCalledWith(db, {
    id: "ch-orfao",
    organization_id: org,
    status: "STOPPED",
  });
});

it("those who already have `social_webhook_id` do not change: the normal path does not even list signatures", async () => {
  provider([{ _id: "wh-1", url: `https://instalacao.example.com/api/v1/webhooks/channel/${token}` }]);
  const { db, updates } = fakeDb([
    { ...channelOrphan, status: "WORKING", metadata: { social_webhook_id: "wh-1" } },
  ]);

  await disconnectSocialAccount(db, org, account, false);

  expect(deletes()).toEqual(["webhooks/settings?webhookId=wh-1"]);
  expect(listagensOfSignature()).toEqual([]);
  expect(updates).toHaveLength(1);
  expect(updates[0]?.patch).toMatchObject({ status: "STOPPED" });
});

it("the signature of ANOTHER token is not touched, and the channel archives anyway", async () => {
  provider([{ _id: "wh-de-outro-canal", url: `https://instalacao.example.com/api/v1/webhooks/channel/${otherToken}` }]);
  const { db, updates } = fakeDb([channelOrphan]);

  await disconnectSocialAccount(db, org, account, false);

  expect(listagensOfSignature()).toHaveLength(1);
  expect(deletes()).toEqual([]);
  expect(updates).toHaveLength(1);
  expect(updates[0]?.patch).toMatchObject({ status: "STOPPED" });
});

it("offline provider holds disconnection — nothing is archived halfway", async () => {
  provider([], { "GET webhooks/settings": 500 });
  const { db, updates } = fakeDb([channelOrphan]);

  await expect(disconnectSocialAccount(db, org, account, false)).rejects.toBeInstanceOf(SocialError);
  expect(updates).toHaveLength(0);
  expect(h.health).not.toHaveBeenCalled();
});

it("orphan channel (account outside the profile) without id: Delete from screen also deletes the subscription via URL", async () => {
  provider([{ _id: "wh-orfao", url: `https://instalacao.example.com/api/v1/webhooks/channel/${token}` }]);
  const out = "d".repeat(24);
  const { db, updates } = fakeDb([{ ...channelOrphan, zernio_account_id: out }]);

  expect(await disconnectSocialAccount(db, org, out, false)).toEqual({
    channel_id: "ch-orfao",
    account_removed: false,
    avisos_fechados: "resolvido",
  });
  expect(deletes()).toEqual(["webhooks/settings?webhookId=wh-orfao"]);
  expect(order.indexOf("DELETE webhooks/settings?webhookId=wh-orfao")).toBeLessThan(
    order.indexOf("db:channel_sessions.update"),
  );
  expect(updates).toHaveLength(1);
  expect(updates[0]?.patch).toMatchObject({ status: "STOPPED", archived_at: expect.any(String) });
});

it("`social_webhook_id` empty does not become DELETE by id: reconciles by URL, like DELETE from Central", async () => {
  provider([{ _id: "wh-orfao", url: `https://instalacao.example.com/api/v1/webhooks/channel/${token}` }]);
  const { db, updates } = fakeDb([{ ...channelOrphan, metadata: { social_webhook_id: "" } }]);

  await disconnectSocialAccount(db, org, account, false);

  expect(listagensOfSignature()).toHaveLength(1);
  expect(deletes()).toEqual(["webhooks/settings?webhookId=wh-orfao"]);
  expect(updates).toHaveLength(1);
});
