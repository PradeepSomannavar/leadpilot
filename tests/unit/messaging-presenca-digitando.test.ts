import { beforeEach, describe, expect, it, vi } from "vitest";

const setPresence = vi.fn(async () => undefined);

let customerTransport: { setPresence: typeof setPresence } | null = { setPresence };

vi.mock("@/lib/waha/client", async (original) => ({
  ...(await original<typeof import("@/lib/waha/client")>()),
  getWahaClient: () => customerTransport,
}));

import { getAdapter } from "@/lib/channels";
import { sinalizarDigitando } from "@/lib/messaging/presenca";

interface RowOfConversation {
  contact_id?: string | null;
  is_group: boolean;
  group_chat_id: string | null;
  contacts: { phone_number: string | null; wa_identity: string | null; wa_lid: string | null } | null;
  channel_sessions:
    | { provider: string; waha_session_name: string | null; meta_phone_number_id: string | null; zernio_account_id: string | null; status: string }
    | null;
}

let row: RowOfConversation | null = null;

let lastCustomer: string | null | undefined = "wamid.DO-CLIENTE";

let filters: Record<string, Array<[string, unknown]>> = {};

let modificadores: Record<string, unknown[][]> = {};

function supabaseOfTest(): never {
  const chainLocal = (table: string) => {
    filters[table] ??= [];
    const chain = {
      select: () => chain,
      eq: (col: string, val: unknown) => {
        filters[table]!.push([col, val]);
        return chain;
      },
      not: (...args: unknown[]) => {
        (modificadores[table] ??= []).push(["not", ...args]);
        return chain;
      },
      order: (...args: unknown[]) => {
        (modificadores[table] ??= []).push(["order", ...args]);
        return chain;
      },
      limit: (...args: unknown[]) => {
        (modificadores[table] ??= []).push(["limit", ...args]);
        return chain;
      },
      maybeSingle: async () =>
        table === "messages"
          ? { data: lastCustomer === undefined ? null : { external_id: lastCustomer }, error: null }
          : { data: row, error: null },


      then: (ok: (v: unknown) => unknown, failure?: (e: unknown) => unknown) =>
        Promise.resolve(
          table === "contact_phones"
            ? { data: extrasOfRecord, error: null }
            : { data: latestReceived, error: null },
        ).then(ok, failure),
    };
    return chain;
  };
  return { from: chainLocal } as never;
}


let extrasOfRecord: Array<{ phone_number: string }> = [];
let latestReceived: Array<{ external_id: string }> = [];

const CONVERSATION_NORMAL: RowOfConversation = {
  is_group: false,
  group_chat_id: null,
  contacts: { phone_number: "+5527999998888", wa_identity: null, wa_lid: null },
  channel_sessions: {
    provider: "waha",
    waha_session_name: "sessao-do-sitio",
    meta_phone_number_id: null,
    zernio_account_id: null,
    status: "WORKING",
  },
};

beforeEach(() => {
  setPresence.mockClear();
  customerTransport = { setPresence };
  row = structuredClone(CONVERSATION_NORMAL);
  lastCustomer = "wamid.DO-CLIENTE";
  extrasOfRecord = [];
  latestReceived = [];
  filters = {};
  modificadores = {};
  vi.restoreAllMocks();
});

describe("signalTyping — plug with extra telephone (Spec 31 B1)", () => {
  it("the 'typing…' comes out for the number the person wrote (the extra one), not for the main one", async () => {

    row!.contact_id = "ficha-1";
    extrasOfRecord = [{ phone_number: "+5531988887777" }];
    latestReceived = [{ external_id: "false_5531988887777@c.us_3EB0XYZ" }];

    await sinalizarDigitando(supabaseOfTest(), { organizationId: "org-1", conversationId: "conv-1" });

    expect(setPresence).toHaveBeenCalledWith("sessao-do-sitio", "5531988887777@c.us", "typing");
    expect(filters.contact_phones).toContainEqual(["organization_id", "org-1"]);


  });

  it("number that came out of the form: the 'typing…' comes out in the main, as the answer", async () => {
    extrasOfRecord = [{ phone_number: "+5531900001111" }];
    latestReceived = [{ external_id: "false_5531988887777@c.us_3EB0XYZ" }];

    await sinalizarDigitando(supabaseOfTest(), { organizationId: "org-1", conversationId: "conv-1" });

    expect(setPresence).toHaveBeenCalledWith("sessao-do-sitio", "5527999998888@c.us", "typing");
  });
});

describe("sinalizarDigitando", () => {
  it("lights up 'typing' in the session number and contact address", async () => {
    await sinalizarDigitando(supabaseOfTest(), { organizationId: "org-1", conversationId: "conv-1" });

    expect(setPresence).toHaveBeenCalledTimes(1);
    expect(setPresence).toHaveBeenCalledWith("sessao-do-sitio", "5527999998888@c.us", "typing");
  });

  it("conversation reading is scoped by organization_id", async () => {
    await sinalizarDigitando(supabaseOfTest(), { organizationId: "org-1", conversationId: "conv-1" });
    expect(filters.conversations).toContainEqual(["organization_id", "org-1"]);
    expect(filters.conversations).toContainEqual(["id", "conv-1"]);
  });

  it("session that is not WORKING does not receive presence call", async () => {
    row!.channel_sessions!.status = "SCAN_QR_CODE";
    await sinalizarDigitando(supabaseOfTest(), { organizationId: "org-1", conversationId: "conv-1" });
    expect(setPresence).not.toHaveBeenCalled();
  });

  it("non-existent conversation does not call the channel and does not launch", async () => {
    row = null;
    await expect(
      sinalizarDigitando(supabaseOfTest(), { organizationId: "org-1", conversationId: "sumiu" }),
    ).resolves.toBeUndefined();
    expect(setPresence).not.toHaveBeenCalled();
  });

  it("contact without possible address does not become a call to the channel", async () => {
    row!.contacts = { phone_number: null, wa_identity: null, wa_lid: null };
    await sinalizarDigitando(supabaseOfTest(), { organizationId: "org-1", conversationId: "conv-1" });
    expect(setPresence).not.toHaveBeenCalled();
  });

  it("transport not configured (VPS without the container) is no-op, not error", async () => {
    customerTransport = null;
    await expect(
      sinalizarDigitando(supabaseOfTest(), { organizationId: "org-1", conversationId: "conv-1" }),
    ).resolves.toBeUndefined();
  });

  it("channel that does not know how to signal presence is no-op", async () => {
    row!.channel_sessions = {
      provider: "zernio",
      waha_session_name: null,
      meta_phone_number_id: null,
      zernio_account_id: "conta-1",
      status: "WORKING",
    };
    expect(getAdapter("zernio").signalTyping).toBeUndefined();
    await expect(
      sinalizarDigitando(supabaseOfTest(), { organizationId: "org-1", conversationId: "conv-1" }),
    ).resolves.toBeUndefined();
    expect(setPresence).not.toHaveBeenCalled();
    expect(filters.messages).toBeUndefined();
  });
});

describe("flagTyping — the message you are responding to", () => {
  const SESSION_OFFICIAL = {
    provider: "meta_cloud",
    waha_session_name: null,
    meta_phone_number_id: "123456",
    zernio_account_id: null,
    status: "WORKING",
  };

  it("the official channel receives the external_id of the client's last message", async () => {


    row!.channel_sessions = { ...SESSION_OFFICIAL };
    const sign = vi.spyOn(getAdapter("meta_cloud"), "signalTyping").mockResolvedValue(undefined);

    await sinalizarDigitando(supabaseOfTest(), { organizationId: "org-1", conversationId: "conv-1" });

    expect(sign).toHaveBeenCalledTimes(1);
    expect(sign).toHaveBeenCalledWith({
      organizationId: "org-1",
      sessionRef: "123456",
      recipient: "5527999998888",
      inboundExternalId: "wamid.DO-CLIENTE",
    });
  });

  it("the search for the latest message is scoped by organization, conversation and direction", async () => {
    row!.channel_sessions = { ...SESSION_OFFICIAL };
    vi.spyOn(getAdapter("meta_cloud"), "signalTyping").mockResolvedValue(undefined);

    await sinalizarDigitando(supabaseOfTest(), { organizationId: "org-1", conversationId: "conv-1" });

    expect(filters.messages).toContainEqual(["organization_id", "org-1"]);
    expect(filters.messages).toContainEqual(["conversation_id", "conv-1"]);
    expect(filters.messages).toContainEqual(["direction", "inbound"]);
  });

  it("takes the MOST RECENT by the time of the message, just one, without reaction or system", async () => {
    row!.channel_sessions = { ...SESSION_OFFICIAL };
    vi.spyOn(getAdapter("meta_cloud"), "signalTyping").mockResolvedValue(undefined);

    await sinalizarDigitando(supabaseOfTest(), { organizationId: "org-1", conversationId: "conv-1" });

    expect(modificadores.messages?.[0]).toEqual(["not", "type", "in", "(reaction,system)"]);
    expect(modificadores.messages?.[1]).toEqual(["order", "sent_at", { ascending: false, nullsFirst: false }]);
    expect(modificadores.messages).toContainEqual(["limit", 1]);
  });

  it("conversation without received message arrives on the channel with null — the channel decides", async () => {
    row!.channel_sessions = { ...SESSION_OFFICIAL };
    lastCustomer = undefined;
    const sign = vi.spyOn(getAdapter("meta_cloud"), "signalTyping").mockResolvedValue(undefined);

    await sinalizarDigitando(supabaseOfTest(), { organizationId: "org-1", conversationId: "conv-1" });

    expect(sign).toHaveBeenCalledWith(expect.objectContaining({ inboundExternalId: null }));
  });
});
