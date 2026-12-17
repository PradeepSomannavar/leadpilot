import { beforeEach, describe, expect, it, vi } from "vitest";

const CONTACT = "aaaaaaaa-aaaa-4aaa-8aaa-aaaaaaaaaaaa";
const ORG = "bbbbbbbb-bbbb-4bbb-8bbb-bbbbbbbbbbbb";
const PATH = `${ORG}/avatars/${CONTACT}.jpg`;


const orders: Array<{ organizationId: string; sessionRef: string; recipient: string }> = [];

const updates: Record<string, unknown>[] = [];

let rowsAffected: { id: string }[] = [];

vi.mock("@/lib/env", () => ({
  env: { INTERNAL_CRON_SECRET: "segredo-de-teste", INTERNAL_SECRET: "segredo-de-teste" },
}));

vi.mock("@/lib/channels", () => ({
  DEFAULT_CHANNEL_PROVIDER: "waha",
  CHANNEL_SESSION_REF_COLUMNS:
    "provider, waha_session_name, meta_phone_number_id, zernio_account_id, datafy_phone_number_id",
  resolveSessionRef: (session: {
    provider: string;
    waha_session_name?: string;
    zernio_account_id?: string;
  }) => {
    if (session.provider === "waha") return session.waha_session_name;
    if (session.provider === "zernio" || session.provider === "zernio_social")
      return session.zernio_account_id;
    return null;
  },
  getAdapter: (provider: string) => {


    if (provider === "zernio_social") return {};
    return {
      fetchProfilePictureUrl: async (input: {
        organizationId: string;
        sessionRef: string;
        recipient: string;
      }) => {
        orders.push(input);
        return "https://cdn.exemplo.invalid/foto.jpg";
      },
    };
  },
}));

vi.mock("@/lib/supabase/admin", () => ({
  createAdminClient: () => ({
    from: (table: string) => ({
      select: () => {
        let data: unknown;
        if (table === "contacts") {
          data = [rowContact];
        } else if (table === "conversations") {
          data = conversationContact;
        } else {


          data = sessionsOfCompany;
        }
        const proxy: Record<string, unknown> = new Proxy(
          {},
          {
            get(t, prop) {
              if (prop === "then") {
                return (ok: (v: unknown) => unknown) =>
                  Promise.resolve({ data: data, error: null }).then(ok);
              }
              if (prop === "maybeSingle") return async () => ({ data: data, error: null });
              return () => proxy;
            },
          },
        );
        return proxy;
      },
      update: (patch: Record<string, unknown>) => {
        const proxy: Record<string, unknown> = new Proxy(
          {},
          {
            get(t, prop) {
              if (prop === "then") {
                return (ok: (v: unknown) => unknown) => {
                  updates.push(patch);
                  return Promise.resolve({ data: rowsAffected, error: null }).then(ok);
                };
              }
              if (prop === "select") {
                return () => {
                  updates.push(patch);
                  return Promise.resolve({ data: rowsAffected, error: null });
                };
              }
              return () => proxy;
            },
          },
        );
        return proxy;
      },
      upsert: async () => ({ error: null }),
    }),
    storage: { from: () => ({ upload: async () => ({ error: null }) }) },
  }),
}));

import { POST } from "@/app/api/v1/cron/contact-avatars/route";

let rowContact: Record<string, unknown> = {};
let conversationContact: unknown = null;
const SOCIAL = {
  provider: "zernio_social",
  zernio_account_id: "conta-social-da-empresa",
  status: "WORKING",
  archived_at: null,
};
let sessionsOfCompany: unknown[] = [SOCIAL];

beforeEach(() => {
  orders.length = 0;
  updates.length = 0;
  rowsAffected = [{ id: CONTACT }];
  sessionsOfCompany = [SOCIAL];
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

function recordedPath() {
  return updates.some((u) => u.avatar_storage_path === PATH);
}

function carimbouWithoutPhoto() {

  return updates.some((u) => u.avatar_storage_path === undefined);
}

describe("photo cron: the photo comes from the contact's conversation connection", () => {
  it("a) conversation in a WORKING session with ref → calls fetchProfilePictureUrl with the ref OF THAT session", async () => {
    rowContact = {
      id: CONTACT,
      organization_id: ORG,
      wa_identity: "phone:+5511999990000",
      wa_lid: null,
      phone_number: "+5511999990000",
      avatar_storage_path: null,
    };
    conversationContact = {
      channel_sessions: {
        provider: "waha",
        waha_session_name: "sessao-do-contato",
        status: "WORKING",
        archived_at: null,
      },
    };

    await call();

    expect(orders).toEqual([
      { organizationId: ORG, sessionRef: "sessao-do-contato", recipient: "5511999990000@c.us" },
    ]);
    expect(recordedPath()).toBe(true);
  });

  it("b) company has a WORKING social session without a reference, but the contact's conversation is WhatsApp → photo requested and recorded", async () => {
    rowContact = {
      id: CONTACT,
      organization_id: ORG,
      wa_identity: "phone:+5511999990000",
      wa_lid: null,
      phone_number: "+5511999990000",
      avatar_storage_path: null,
    };
    conversationContact = {
      channel_sessions: {
        provider: "waha",
        waha_session_name: "sessao-waha-do-contato",
        status: "WORKING",
        archived_at: null,
      },
    };

    await call();


    expect(orders).toEqual([
      { organizationId: ORG, sessionRef: "sessao-waha-do-contato", recipient: "5511999990000@c.us" },
    ]);
    expect(recordedPath()).toBe(true);
  });

  it("c) conversation in a STOPPED session → does not call the channel, stamps without photo", async () => {
    rowContact = {
      id: CONTACT,
      organization_id: ORG,
      wa_identity: "phone:+5511999990000",
      wa_lid: null,
      phone_number: "+5511999990000",
      avatar_storage_path: null,
    };
    conversationContact = {
      channel_sessions: {
        provider: "waha",
        waha_session_name: "sessao-parada",
        status: "STOPPED",
        archived_at: null,
      },
    };

    await call();

    expect(orders).toEqual([]);
    expect(carimbouWithoutPhoto()).toBe(true);
    expect(recordedPath()).toBe(false);
  });

  it("c) archived conversation → does not call the channel, stamps without photo", async () => {
    rowContact = {
      id: CONTACT,
      organization_id: ORG,
      wa_identity: "phone:+5511999990000",
      wa_lid: null,
      phone_number: "+5511999990000",
      avatar_storage_path: null,
    };
    conversationContact = {
      channel_sessions: {
        provider: "waha",
        waha_session_name: "sessao-arquivada",
        status: "WORKING",
        archived_at: "2026-10-20T10:00:00Z",
      },
    };

    await call();

    expect(orders).toEqual([]);
    expect(carimbouWithoutPhoto()).toBe(true);
    expect(recordedPath()).toBe(false);
  });

  it("d1) contact without conversation and company with message connection that seeks photo → asks for company connection", async () => {
    rowContact = {
      id: CONTACT,
      organization_id: ORG,
      wa_identity: "phone:+5511999990000",
      wa_lid: null,
      phone_number: "+5511999990000",
      avatar_storage_path: null,
    };
    conversationContact = null;

    sessionsOfCompany = [
      SOCIAL,
      { provider: "waha", waha_session_name: "sessao-da-empresa", status: "WORKING", archived_at: null },
    ];

    await call();

    expect(orders).toEqual([
      { organizationId: ORG, sessionRef: "sessao-da-empresa", recipient: "5511999990000@c.us" },
    ]);
    expect(recordedPath()).toBe(true);
  });

  it("d2) contact without conversation and company only with social connection → does not call the channel, stamps without photo", async () => {
    rowContact = {
      id: CONTACT,
      organization_id: ORG,
      wa_identity: "phone:+5511999990000",
      wa_lid: null,
      phone_number: "+5511999990000",
      avatar_storage_path: null,
    };
    conversationContact = null;

    await call();

    expect(orders).toEqual([]);
    expect(carimbouWithoutPhoto()).toBe(true);
    expect(recordedPath()).toBe(false);
  });

  it("e) conversation session is adapter without fetchProfilePictureUrl (social) → stamp without photo, without error", async () => {
    rowContact = {
      id: CONTACT,
      organization_id: ORG,
      wa_identity: "phone:+5511999990000",
      wa_lid: null,
      phone_number: "+5511999990000",
      avatar_storage_path: null,
    };
    conversationContact = {
      channel_sessions: {
        provider: "zernio_social",
        zernio_account_id: "conta-social-da-empresa",
        status: "WORKING",
        archived_at: null,
      },
    };

    await call();

    expect(orders).toEqual([]);
    expect(carimbouWithoutPhoto()).toBe(true);
    expect(recordedPath()).toBe(false);
  });
});
