import { beforeEach, expect, it, vi } from "vitest";

const h = vi.hoisted(() => ({ fetch: vi.fn() }));
vi.mock("@/lib/webhooks/secrets", () => ({
  decryptWebhookSecret: async () => "provider-key",
  encryptWebhookSecret: async () => "nova-cifra",
}));
vi.mock("../zernio/credentials", () => ({ zernioBaseUrl: () => "https://zernio.test" }));

import { configureSocialIntegration } from "./store";

const org = "org-1";
const profile = "p".repeat(24);

type Writing = { tabela: string; patch: Record<string, unknown>; filtros: Record<string, unknown> };

function fakeDb() {
  const writes: Writing[] = [];
  const db = {
    from(table: string) {
      const filters: Record<string, unknown> = {};
      let patch: Record<string, unknown> | null = null;
      let inserted = false;
      const q = {
        select: () => q,
        upsert: (p: Record<string, unknown>) => ((patch = p), (inserted = true), q),
        update: (p: Record<string, unknown>) => ((patch = p), q),
        eq: (k: string, v: unknown) => ((filters[k] = v), q),
        is: (k: string, v: unknown) => ((filters[k] = v), q),
        maybeSingle: async () => {
          if (inserted) {
            writes.push({ tabela: table, patch: patch ?? {}, filtros: filters });
            return { data: null, error: null };
          }
          return { data: { profile_id: profile }, error: null };
        },
        then: (resolve: (r: unknown) => void) => {
          if (patch && !inserted) writes.push({ tabela: table, patch, filtros: filters });
          resolve({ data: null, error: null });
        },
      };
      return q;
    },
  };
  return { db: db as never, escritas: writes };
}

beforeEach(() => {
  vi.clearAllMocks();
  vi.stubGlobal("fetch", h.fetch);
  h.fetch.mockResolvedValue(
    new Response(JSON.stringify({ profiles: [{ _id: profile }] })),
  );
});

it("Rewrites the key copy in all profile channels, including archived ones", async () => {
  const { db, escritas: writesLocal } = fakeDb();
  await configureSocialIntegration(db, org, "nova-chave-do-provedor", profile);
  const channels = writesLocal.filter((e) => e.tabela === "channel_sessions");
  expect(channels).toHaveLength(1);
  expect(channels[0]?.patch).toMatchObject({ zernio_token_encrypted: "nova-cifra" });
  expect(channels[0]?.filtros).toEqual({ organization_id: org, provider: "zernio_social" });
  expect(channels[0]?.filtros).not.toHaveProperty("archived_at");
});

it("Still rejects a different profile without touching channels", async () => {
  const { db, escritas: writesLocal2 } = fakeDb();
  const other = "o".repeat(24);
  h.fetch.mockResolvedValue(
    new Response(JSON.stringify({ profiles: [{ _id: profile }, { _id: other }] })),
  );
  await expect(configureSocialIntegration(db, org, "chave", other)).rejects.toThrow(
    /another profile/,
  );
  expect(writesLocal2.filter((e) => e.tabela === "channel_sessions")).toHaveLength(0);
});
