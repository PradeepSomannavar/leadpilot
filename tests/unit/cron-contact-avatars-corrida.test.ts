import { beforeEach, describe, expect, it, vi } from "vitest";

const CONTACT = "aaaaaaaa-aaaa-4aaa-8aaa-aaaaaaaaaaaa";
const ORG = "bbbbbbbb-bbbb-4bbb-8bbb-bbbbbbbbbbbb";
const PATH = `${ORG}/avatars/${CONTACT}.jpg`;


let rowsAffected: { id: string }[] = [];
const updatesContacts: { patch: Record<string, unknown>; filtros: Record<string, unknown> }[] = [];
const upsertsQueue: Record<string, unknown>[] = [];
const uploads: string[] = [];

vi.mock("@/lib/env", () => ({
  env: { INTERNAL_CRON_SECRET: "segredo-de-teste", INTERNAL_SECRET: "segredo-de-teste" },
}));

vi.mock("@/lib/channels", () => ({
  DEFAULT_CHANNEL_PROVIDER: "waha",
  CHANNEL_SESSION_REF_COLUMNS: "provider, waha_session_name",
  resolveSessionRef: (session: { waha_session_name: string }) => session.waha_session_name,
  getAdapter: () => ({
    fetchProfilePictureUrl: async () => "https://cdn.exemplo.invalid/foto.jpg",
  }),
}));

vi.mock("@/lib/supabase/admin", () => ({
  createAdminClient: () => ({
    from: (table: string) => ({
      select: () => {
        const data =
          table === "contacts"
            ? [{ id: CONTACT, organization_id: ORG, wa_identity: "phone:+5511999990000", avatar_storage_path: null }]
            : table === "conversations"
              ? {
                  channel_sessions: {
                    provider: "waha",
                    waha_session_name: "sessao-de-teste",
                    status: "WORKING",
                    archived_at: null,
                  },
                }
              : { waha_session_name: "sessao-de-teste", provider: "waha" };
        const proxy: Record<string, unknown> = new Proxy(
          {},
          {
            get(t, prop) {
              if (prop === "then") {
                return (ok: (v: unknown) => unknown) => Promise.resolve({ data: data, error: null }).then(ok);
              }
              if (prop === "maybeSingle") return async () => ({ data: data, error: null });
              return () => proxy;
            },
          },
        );
        return proxy;
      },
      update: (patch: Record<string, unknown>) => {
        const filters: Record<string, unknown> = {};
        const proxy: Record<string, unknown> = new Proxy(
          {},
          {
            get(t, prop) {
              if (prop === "then") {
                return (ok: (v: unknown) => unknown) => {
                  updatesContacts.push({ patch, filtros: filters });
                  return Promise.resolve({ data: rowsAffected, error: null }).then(ok);
                };
              }
              if (prop === "eq") {
                return (col: string, val: unknown) => {
                  filters[col] = val;
                  return proxy;
                };
              }
              if (prop === "select") {
                return () => {
                  updatesContacts.push({ patch, filtros: filters });
                  return Promise.resolve({ data: rowsAffected, error: null });
                };
              }
              return () => proxy;
            },
          },
        );
        return proxy;
      },
      upsert: async (payload: Record<string, unknown>) => {
        upsertsQueue.push(payload);
        return { error: null };
      },
    }),
    storage: {
      from: () => ({
        upload: async (path: string) => {
          uploads.push(path);
          return { error: null };
        },
      }),
    },
  }),
}));

import { POST } from "@/app/api/v1/cron/contact-avatars/route";

beforeEach(() => {
  updatesContacts.length = 0;
  upsertsQueue.length = 0;
  uploads.length = 0;
  rowsAffected = [{ id: CONTACT }];
  vi.stubGlobal(
    "fetch",
    vi.fn(async () => new Response(new Uint8Array([1, 2, 3]), { status: 200 })),
  );
});

function call(): Promise<Response> {
  return POST(
    new Request("http://localhost/api/v1/cron/contact-avatars", {
      method: "POST",
      headers: { authorization: "Bearer segredo-de-teste" },
    }) as never,
  );
}

describe("profile photo cron vs. anonymization", () => {
  it("recording the photo requires is_anonymized=false — it is not enough to have filtered in SELECT", async () => {
    await call();

    const stamp = updatesContacts.find((u) => u.patch.avatar_storage_path === PATH);
    expect(stamp, "o cron deveria gravar o caminho da foto").toBeDefined();
    expect(stamp?.filtros).toMatchObject({
      id: CONTACT,
      organization_id: ORG,
      is_anonymized: false,
    });
  });

  it("anonymized during download: does not record the pointer AND returns the file to the compose queue", async () => {
    rowsAffected = [];

    const answer = await call();
    expect(answer.status).toBe(200);

    expect(uploads).toContain(PATH);
    expect(upsertsQueue).toHaveLength(1);
    expect(upsertsQueue[0]).toMatchObject({
      organization_id: ORG,
      bucket: "whatsapp-media",
      object_path: PATH,
      status: "pending",
    });
  });
});
