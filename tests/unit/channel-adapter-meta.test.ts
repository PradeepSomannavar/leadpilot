import { afterEach, describe, expect, it, vi } from "vitest";

import { getAdapter } from "@/lib/channels";
import { resolveMetaCreds } from "@/lib/channels/meta/credentials";
import { createAdminClient } from "@/lib/supabase/admin";

const sessionInDatabase: {
  token: string | null;
  porOrg: Record<string, { cifrado: string; token: string }> | null;
  erro: { code?: string; message?: string } | null;
  decifravel: boolean;
} = { token: null, porOrg: null, erro: null, decifravel: true };

function chain(filters: Record<string, unknown>): Record<string, unknown> {
  const target: Record<string, unknown> = {
    maybeSingle: async () => {
      if (sessionInDatabase.erro) return { data: null, error: sessionInDatabase.erro };
      const key = `${filters.organization_id ?? ""}|${filters.meta_phone_number_id ?? ""}`;
      const ofOrg = sessionInDatabase.porOrg?.[key];
      const encrypted = sessionInDatabase.porOrg
        ? (ofOrg?.cifrado ?? null)
        : sessionInDatabase.token
          ? "\\xdeadbeef"
          : null;
      return {
        data: encrypted
          ? { meta_phone_number_id: "sessao-pn", meta_token_encrypted: encrypted }
          : null,
        error: null,
      };
    },
  };
  target.select = () => target;
  target.eq = (col: string, val: unknown) => {
    filters[col] = val;
    return target;
  };
  target.is = () => target;
  return target;
}

vi.mock("@/lib/supabase/admin", () => ({
  createAdminClient: () => ({
    from: () => chain({}),
    rpc: async (name: string, args: { ciphertext?: string }) => {
      if (name !== "fn_decrypt_oauth" || !sessionInDatabase.decifravel) {
        return { data: null, error: null };
      }
      const encrypted = String(args?.ciphertext ?? "");
      const ofOrg = Object.values(sessionInDatabase.porOrg ?? {}).find((s) => s.cifrado === encrypted);
      return {
        data: ofOrg?.token ?? (sessionInDatabase.porOrg ? null : sessionInDatabase.token),
        error: null,
      };
    },
  }),
}));

const a = () => getAdapter("meta_cloud");

const ORG = "00000000-0000-4000-8000-000000000236";


const NUMBER_DO_ENV = "1103328999528818";

function configure() {
  vi.stubEnv("META_PHONE_NUMBER_ID", "1103328999528818");
  vi.stubEnv("META_SYSTEM_USER_TOKEN", "tok");
  vi.stubEnv("META_GRAPH_VERSION", "v19.0");
}

function stubFetch(answer: unknown, ok = true) {
  const spy = vi.fn().mockResolvedValue({
    ok,
    status: ok ? 200 : 400,
    json: async () => answer,
  });
  vi.stubGlobal("fetch", spy);
  return spy;
}

afterEach(() => {
  vi.unstubAllEnvs();
  vi.unstubAllGlobals();
  sessionInDatabase.token = null;
  sessionInDatabase.porOrg = null;
  sessionInDatabase.erro = null;
  sessionInDatabase.decifravel = true;
});

describe("adapter meta_cloud — addressing", () => {
  it("phone becomes E.164 in DIGITS, without + and without suffix", () => {

    expect(a().resolveRecipient({
      isGroup: false, groupChatId: null, phoneNumber: "+55 (31) 99896-6398", waIdentity: null,
    })).toBe("5531998966398");
  });

  it("group returns null — the groups API is not part of this seam", () => {
    expect(a().resolveRecipient({
      isGroup: true, groupChatId: "123@g.us", phoneNumber: "+5531999998888", waIdentity: null,
    })).toBeNull();
  });

  it("without phone returns null — there is no `lid` on this channel", () => {
    expect(a().resolveRecipient({
      isGroup: false, groupChatId: null, phoneNumber: null, waIdentity: "lid:12345",
    })).toBeNull();
  });
});

describe("adapter meta_cloud — configuration", () => {
  it("isConfigured is ALWAYS true — the credential can live in the session, and this is synchronous", () => {
    vi.stubEnv("META_PHONE_NUMBER_ID", "");
    vi.stubEnv("META_SYSTEM_USER_TOKEN", "");
    expect(a().isConfigured()).toBe(true);
    configure();
    expect(a().isConfigured()).toBe(true);
  });

  it("without credential NO sending LAUNCHES meta_not_configured — and nothing goes to the network", async () => {
    vi.stubEnv("META_PHONE_NUMBER_ID", "");
    vi.stubEnv("META_SYSTEM_USER_TOKEN", "");
    const spy = vi.fn();
    vi.stubGlobal("fetch", spy);
    await expect(
      a().send({ organizationId: ORG, sessionRef: "x", to: "5531999", kind: "text", body: "oi" }),
    ).rejects.toThrow(/meta_not_configured/);
    expect(spy).not.toHaveBeenCalled();
  });

  it("the codes carry the name of the provider — that's why they live in the adapter", () => {
    expect(a().codes.notConfigured).toContain("meta");
    expect(a().codes.sendFailed).toContain("meta");
  });
});

describe("adapter meta_cloud — sending", () => {
  it("text goes as type:text and the phone_number_id goes in the URL, not in the body", async () => {
    configure();
    const spy = stubFetch({ messages: [{ id: "wamid.T" }] });
    const r = await a().send({ organizationId: ORG, sessionRef: NUMBER_DO_ENV, to: "5531998966398", kind: "text", body: "oi" });

    expect(r).toEqual({ externalId: "wamid.T" });
    const [url, init] = spy.mock.calls[0]!;
    expect(url).toContain("/v19.0/1103328999528818/messages");
    const body = JSON.parse(init.body as string) as Record<string, unknown>;
    expect(body).toMatchObject({ messaging_product: "whatsapp", to: "5531998966398", type: "text" });
    expect(body).not.toHaveProperty("session");
  });

  it("audio takes voice:true — without this it becomes a music attachment, not a voice note", async () => {
    configure();
    const spy = stubFetch({ messages: [{ id: "wamid.A" }] });
    await a().send({
      organizationId: ORG, sessionRef: NUMBER_DO_ENV, to: "5531998966398", kind: "audio",
      media: { url: "https://x/a.ogg", mime: "audio/ogg" },
    });
    const body = JSON.parse(spy.mock.calls[0]![1].body as string) as {
      type: string; audio: { link: string; voice: boolean };
    };
    expect(body.type).toBe("audio");
    expect(body.audio.voice).toBe(true);
  });

  it("image has caption; document takes filename", async () => {
    configure();
    const spy = stubFetch({ messages: [{ id: "wamid.I" }] });
    await a().send({
      organizationId: ORG, sessionRef: NUMBER_DO_ENV, to: "5531", kind: "image",
      media: { url: "https://x/a.jpg", mime: "image/jpeg", caption: "olha" },
    });
    expect(JSON.parse(spy.mock.calls[0]![1].body as string).image).toEqual({
      link: "https://x/a.jpg", caption: "olha",
    });

    const spy2 = stubFetch({ messages: [{ id: "wamid.D" }] });
    await a().send({
      organizationId: ORG, sessionRef: NUMBER_DO_ENV, to: "5531", kind: "document",
      media: { url: "https://x/a.pdf", mime: "application/pdf", filename: "contrato.pdf" },
    });
    expect(JSON.parse(spy2.mock.calls[0]![1].body as string).document).toMatchObject({
      filename: "contrato.pdf",
    });
  });

  it("Meta error throws with `details`, which says WHICH parameter diverged", async () => {
    configure();
    stubFetch(
      {
        error: {
          code: 131009,
          message: "Parameter value is not valid",
          error_data: { details: "to: número em formato inválido" },
        },
      },
      false,
    );
    await expect(
      a().send({ organizationId: ORG, sessionRef: NUMBER_DO_ENV, to: "+5531", kind: "text", body: "oi" }),
    ).rejects.toThrow(/131009.*formato inválido/);
  });

  it("contact goes as type:contacts with formatted_name and wa_id", async () => {
    configure();
    const spy = stubFetch({ messages: [{ id: "wamid.C" }] });
    const r = await a().send({
      organizationId: "org-1",
      sessionRef: NUMBER_DO_ENV,
      to: "5531998966398",
      kind: "contact",
      contact: {
        fullName: "Maria Silva",
        phoneNumber: "+5511999887766",
        whatsappId: "5511999887766",
        vcard: "BEGIN:VCARD…",
      },
    });

    expect(r).toEqual({ externalId: "wamid.C" });
    const body = JSON.parse(spy.mock.calls[0]![1].body as string) as {
      type: string;
      contacts: Array<{ name: { formatted_name: string }; phones: Array<{ wa_id: string }> }>;
    };
    expect(body.type).toBe("contacts");
    expect(body.contacts[0]?.name.formatted_name).toBe("Maria Silva");
    expect(body.contacts[0]?.phones[0]?.wa_id).toBe("5511999887766");
  });

  it("response without id returns externalId null, without overflow", async () => {
    configure();
    stubFetch({ messages: [] });
    const r = await a().send({ organizationId: ORG, sessionRef: NUMBER_DO_ENV, to: "5531", kind: "text", body: "oi" });
    expect(r).toEqual({ externalId: null });
  });
});

describe("adapter meta_cloud — received media", () => {
  it("resolves the media_id in the Graph and downloads the bytes with the session credential", async () => {
    configure();
    sessionInDatabase.token = "token-da-sessao";
    const bytes = new Uint8Array([79, 103, 103, 83]);
    const spy = vi
      .fn()
      .mockResolvedValueOnce({
        ok: true,
        status: 200,
        statusText: "OK",
        json: async () => ({
          id: "987654321",
          url: "https://lookaside.fbsbx.com/whatsapp_business/attachments/?mid=987654321",
          mime_type: "audio/ogg; codecs=opus",
        }),
      })
      .mockResolvedValueOnce({
        ok: true,
        status: 200,
        statusText: "OK",
        headers: new Headers({ "content-type": "audio/ogg" }),
        arrayBuffer: async () => bytes.buffer,
      });
    vi.stubGlobal("fetch", spy);

    const media = await a().fetchInboundMedia!({
      organizationId: ORG,
      sessionRef: "sessao-pn",
      url: "meta-media:987654321",
      hintMime: "audio/ogg; codecs=opus",
    });

    expect([...media.buffer]).toEqual([79, 103, 103, 83]);
    expect(media.mime).toBe("audio/ogg");
    expect(spy.mock.calls.map(([url]) => url)).toEqual([
      "https://graph.facebook.com/v19.0/987654321",
      "https://lookaside.fbsbx.com/whatsapp_business/attachments/?mid=987654321",
    ]);
    for (const [, init] of spy.mock.calls) {
      expect((init.headers as Record<string, string>).Authorization).toBe(
        "Bearer token-da-sessao",
      );
    }
  });
});

describe("credential per session — what unlocks multi-tenant", () => {
  it("with a token in the SESSION, the env is no longer valid", async () => {


    configure();
    sessionInDatabase.token = "token-da-sessao";
    const spy = stubFetch({ messages: [{ id: "wamid.S" }] });

    await a().send({ organizationId: ORG, sessionRef: "sessao-pn", to: "5531", kind: "text", body: "oi" });

    const [, init] = spy.mock.calls[0]!;
    expect((init.headers as Record<string, string>).Authorization).toBe("Bearer token-da-sessao");
  });

  it("without token in ENV NUMBER session, crashes in env — single number installation continues to work", async () => {
    configure();
    sessionInDatabase.token = null;
    const spy = stubFetch({ messages: [{ id: "wamid.E" }] });

    await a().send({ organizationId: ORG, sessionRef: NUMBER_DO_ENV, to: "5531", kind: "text", body: "oi" });

    const [url, init] = spy.mock.calls[0]!;
    expect(String(url)).toContain("/1103328999528818/messages");
    expect((init.headers as Record<string, string>).Authorization).toBe("Bearer tok");
  });

  it("without token in a session of OTHER number, the env reservation is not valid: meta_not_configured", async () => {
    configure();
    sessionInDatabase.token = null;
    const spy = vi.fn();
    vi.stubGlobal("fetch", spy);
    await expect(
      a().send({ organizationId: ORG, sessionRef: "outro-numero", to: "5531", kind: "text", body: "oi" }),
    ).rejects.toThrow(/meta_not_configured/);
    expect(spy).not.toHaveBeenCalled();
  });

  it("unreadable token in a session from ANOTHER number, with valid env: no call goes out", async () => {
    configure();
    sessionInDatabase.token = "cifrado-existe";
    sessionInDatabase.decifravel = false;
    const spy = vi.fn();
    vi.stubGlobal("fetch", spy);
    await expect(
      a().send({ organizationId: ORG, sessionRef: "outro-numero", to: "5531", kind: "text", body: "oi" }),
    ).rejects.toThrow(/meta_not_configured/);
    await a().signalTyping!({
      organizationId: ORG, sessionRef: "outro-numero", recipient: "5531", inboundExternalId: "wamid.IN",
    });
    expect(await a().checkHealth!({ organizationId: ORG, sessionRef: "outro-numero" })).toEqual({
      reachable: false, status: null, detail: "sem_credencial_para_a_sessao",
    });
    expect(spy).not.toHaveBeenCalled();
  });
});

describe("resolveMetaCreds — the env reservation is only valid for her number", () => {
  it("another phoneNumberId without token → null", async () => {
    configure();
    sessionInDatabase.token = null;
    expect(await resolveMetaCreds(createAdminClient(), { organizationId: ORG, phoneNumberId: "outro-numero" }))
      .toBeNull();
  });

  it("the phoneNumberId of the tokenless env → the env credential", async () => {
    configure();
    sessionInDatabase.token = null;
    expect(
      await resolveMetaCreds(createAdminClient(), { organizationId: ORG, phoneNumberId: NUMBER_DO_ENV }),
    ).toMatchObject({ phoneNumberId: NUMBER_DO_ENV, token: "tok", source: "env" });
  });

  it("lookup without number (legacy path without official session) → the env credential", async () => {
    configure();
    sessionInDatabase.token = null;
    expect(await resolveMetaCreds(createAdminClient(), { organizationId: ORG, phoneNumberId: "" }))
      .toMatchObject({ phoneNumberId: NUMBER_DO_ENV, source: "env" });
  });

  it("session with readable token → her credential, even with env filled in", async () => {
    configure();
    sessionInDatabase.token = "token-da-sessao";
    expect(await resolveMetaCreds(createAdminClient(), { organizationId: ORG, phoneNumberId: "sessao-pn" }))
      .toMatchObject({ phoneNumberId: "sessao-pn", token: "token-da-sessao", source: "session" });
  });
});

describe("eligibility is from `send` — the outcomes of #674", () => {
  it("valid session WITHOUT environment: the send leaves, with the session token", async () => {
    sessionInDatabase.token = "token-da-sessao";
    const spy = stubFetch({ messages: [{ id: "wamid.S" }] });

    const r = await a().send({ organizationId: ORG, sessionRef: "sessao-pn", to: "5531", kind: "text", body: "oi" });

    expect(r).toEqual({ externalId: "wamid.S" });
    const [url, init] = spy.mock.calls[0]!;
    expect(String(url)).toContain("/sessao-pn/messages");
    expect((init.headers as Record<string, string>).Authorization).toBe("Bearer token-da-sessao");
  });

  it("session ABSENT and without environment: throws meta_not_configured", async () => {
    const spy = vi.fn();
    vi.stubGlobal("fetch", spy);
    await expect(
      a().send({ organizationId: ORG, sessionRef: "sessao-pn", to: "5531", kind: "text", body: "oi" }),
    ).rejects.toThrow(/meta_not_configured/);
    expect(spy).not.toHaveBeenCalled();
  });

  it("QUERY failure closes the action with the code — does not fall into the env", async () => {


    configure();
    sessionInDatabase.erro = { code: "PGRST116", message: "duas linhas casaram" };
    const spy = vi.fn();
    vi.stubGlobal("fetch", spy);
    await expect(
      a().send({ organizationId: ORG, sessionRef: "sessao-pn", to: "5531", kind: "text", body: "oi" }),
    ).rejects.toThrow(/meta_creds_lookup_failed/);
    expect(spy).not.toHaveBeenCalled();
  });

  it("decryption that fails, without env: meta_not_configured (does not become `sent` without id)", async () => {
    sessionInDatabase.token = "cifrado-existe";
    sessionInDatabase.decifravel = false;
    const spy = vi.fn();
    vi.stubGlobal("fetch", spy);
    await expect(
      a().send({ organizationId: ORG, sessionRef: "sessao-pn", to: "5531", kind: "text", body: "oi" }),
    ).rejects.toThrow(/meta_not_configured/);
    expect(spy).not.toHaveBeenCalled();
  });

  it("two organizations: each shipment leaves with YOUR tenant's token", async () => {
    const OTHER = "00000000-0000-4000-8000-0000000000bb";
    sessionInDatabase.porOrg = {
      [`${ORG}|pn-a`]: { cifrado: "\\xaa", token: "tok-A" },
      [`${OTHER}|pn-b`]: { cifrado: "\\xbb", token: "tok-B" },
    };
    const spy = stubFetch({ messages: [{ id: "wamid.X" }] });

    await a().send({ organizationId: ORG, sessionRef: "pn-a", to: "5531", kind: "text", body: "oi" });
    await a().send({ organizationId: OTHER, sessionRef: "pn-b", to: "5531", kind: "text", body: "oi" });

    const auth = spy.mock.calls.map((c) => (c[1].headers as Record<string, string>).Authorization);
    expect(auth).toEqual(["Bearer tok-A", "Bearer tok-B"]);
  });
});

describe("adapter meta_cloud — digitando", () => {
  const SIGN = {
    organizationId: ORG,
    sessionRef: NUMBER_DO_ENV,
    recipient: "5531998966398",
    inboundExternalId: "wamid.RECEBIDA",
  };

  it("marks the received message as read WITH the indicator, in the phone_number_id of the URL", async () => {


    configure();
    const spy = stubFetch({ success: true });
    await a().signalTyping!(SIGN);

    expect(spy).toHaveBeenCalledTimes(1);
    const [url, init] = spy.mock.calls[0]!;
    expect(url).toContain("/v19.0/1103328999528818/messages");
    expect(init.method).toBe("POST");
    expect(JSON.parse(init.body as string)).toEqual({
      messaging_product: "whatsapp",
      status: "read",
      message_id: "wamid.RECEBIDA",
      typing_indicator: { type: "text" },
    });
  });

  it("without a message from the client to respond to, it's no-op — nothing goes to the network", async () => {
    configure();
    const spy = vi.fn();
    vi.stubGlobal("fetch", spy);
    await expect(a().signalTyping!({ ...SIGN, inboundExternalId: null })).resolves.toBeUndefined();
    expect(spy).not.toHaveBeenCalled();
  });

  it("without credential it is no-op, not error — the indicator is decoration", async () => {
    vi.stubEnv("META_PHONE_NUMBER_ID", "");
    vi.stubEnv("META_SYSTEM_USER_TOKEN", "");
    const spy = vi.fn();
    vi.stubGlobal("fetch", spy);
    await expect(a().signalTyping!(SIGN)).resolves.toBeUndefined();
    expect(spy).not.toHaveBeenCalled();
  });

  it("Graph throws a refusal with the code — the one who swallows is the one who calls", async () => {
    configure();
    stubFetch({ error: { code: 131009, message: "Parameter value is not valid" } }, false);
    await expect(a().signalTyping!(SIGN)).rejects.toThrow(/meta_131009/);
  });

  it("two organizations: each signal leaves with YOUR tenant's token", async () => {
    const OTHER = "00000000-0000-4000-8000-0000000000bb";
    sessionInDatabase.porOrg = {
      [`${ORG}|pn-a`]: { cifrado: "\\xaa", token: "tok-A" },
      [`${OTHER}|pn-b`]: { cifrado: "\\xbb", token: "tok-B" },
    };
    const spy = stubFetch({ success: true });

    await a().signalTyping!({ ...SIGN, organizationId: ORG, sessionRef: "pn-a" });
    await a().signalTyping!({ ...SIGN, organizationId: OTHER, sessionRef: "pn-b" });

    const auth = spy.mock.calls.map((c) => (c[1].headers as Record<string, string>).Authorization);
    expect(auth).toEqual(["Bearer tok-A", "Bearer tok-B"]);
  });

  it("uses the SESSION token when it exists, such as sending", async () => {
    configure();
    sessionInDatabase.token = "tok-da-sessao";
    const spy = stubFetch({ success: true });
    await a().signalTyping!(SIGN);
    const [url, init] = spy.mock.calls[0]!;
    expect(url).toContain("/sessao-pn/messages");
    expect((init.headers as Record<string, string>).Authorization).toBe("Bearer tok-da-sessao");
  });
});
