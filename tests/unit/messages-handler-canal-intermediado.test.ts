import { afterEach, describe, expect, it, vi } from "vitest";

import { sendMessageHandler } from "@/app/api/v1/messages/_handler";
import type { HandlerCtx } from "@/lib/api/handlers/types";
import type { SendMessageInput } from "@/lib/schemas";
import {
  colunasDoEmbed,
  colunasDoSelect,
  criarDubleDoHandler,
  projetar,
} from "@/tests/helpers/duble-do-handler";

const ORG = "11111111-1111-4111-8111-111111111111";
const CONV = "22222222-2222-4222-8222-222222222222";
const CONTACT = "33333333-3333-4333-8333-333333333333";
const SESSION = "44444444-4444-4444-8444-444444444444";
const USER = "55555555-5555-4555-8555-555555555555";
const ACCOUNT = "6a3572a15f7d1751ab117832";
const THREAD = "6a76a2dc4b8fe115e5f6c300";

const credentialOfSession: {
  token: string | null;
  porOrg: Record<string, { cifrado: string; token: string }> | null;
  erro: { code?: string; message?: string } | null;
  decifravel: boolean;
} = { token: null, porOrg: null, erro: null, decifravel: true };

vi.mock("@/lib/supabase/admin", () => ({
  createAdminClient: () => ({
    storage: {
      from: () => ({
        createSignedUrl: async () => ({
          data: { signedUrl: "https://signed.example/a.jpg" },
          error: null,
        }),
      }),
    },
    from: () => {
      const filters: Record<string, unknown> = {};
      const target: Record<string, unknown> = {
        maybeSingle: async () => {
          if (credentialOfSession.erro) return { data: null, error: credentialOfSession.erro };
          const key = `${filters.organization_id ?? ""}|${filters.meta_phone_number_id ?? ""}`;
          const ofOrg = credentialOfSession.porOrg?.[key];
          const encrypted = credentialOfSession.porOrg
            ? (ofOrg?.cifrado ?? null)
            : credentialOfSession.token
              ? "\\xdeadbeef"
              : null;
          return {
            data: encrypted
              ? {
                  meta_phone_number_id: String(filters.meta_phone_number_id ?? "pn"),
                  meta_token_encrypted: encrypted,
                }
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
    },
    rpc: async (name: string, args: { ciphertext?: string }) => {
      if (name !== "fn_decrypt_oauth" || !credentialOfSession.decifravel) {
        return { data: null, error: null };
      }
      const encrypted = String(args?.ciphertext ?? "");
      const ofOrg = Object.values(credentialOfSession.porOrg ?? {}).find((s) => s.cifrado === encrypted);
      return {
        data: ofOrg?.token ?? (credentialOfSession.porOrg ? null : credentialOfSession.token),
        error: null,
      };
    },
  }),
}));
vi.mock("@/lib/audit", () => ({ audit: vi.fn(async () => {}) }));

type Row = Record<string, unknown>;



interface Shape {
  providerConversationId?: string | null;
  provider?: string;

  archivedAt?: string | null;
}

function conversationComplete(shape: Shape = {}): Row {
  const provider = shape.provider ?? "zernio";
  return {
    id: CONV,
    organization_id: ORG,
    contact_id: CONTACT,
    channel_session_id: SESSION,
    is_group: false,
    group_chat_id: null,
    provider_conversation_id: shape.providerConversationId ?? null,
    contacts: { phone_number: "+595991733685", wa_identity: null, wa_lid: "999888", is_blocked: false },
    channel_sessions: {
      provider,
      waha_session_name: provider === "waha" ? "default" : null,
      meta_phone_number_id: provider === "meta_cloud" ? "1103328999528818" : null,
      zernio_account_id: provider === "zernio" ? ACCOUNT : null,
      status: "WORKING",
      archived_at: shape.archivedAt ?? null,
    },
  };
}

function doubleOf(rowComplete: Row, mirrorTemplate: Row | null = null) {
  const { supabase, capturas } = criarDubleDoHandler({
    conversation: rowComplete,
    templateRow: mirrorTemplate,
    projetarConversa: true,
  });
  const state = {
    get selects() {
      return capturas.selects.conversations!;
    },
    get message() {
      return capturas.inserts.messages!.at(-1) ?? null;
    },
    get contactPatch() {
      return capturas.patches.contacts!.at(-1) ?? null;
    },
    get contactFilters() {
      return Object.fromEntries(
        (capturas.filtros.contacts ?? []).map((f) => [f.coluna, f.valor]),
      );
    },
  };
  return { supabase, estado: state };
}

const ctx: HandlerCtx = {
  organization_id: ORG,
  actor: { type: "user", id: USER },
  requestId: "req-1",
};
const text = (over: Partial<SendMessageInput> = {}): SendMessageInput =>
  ({ conversation_id: CONV, type: "text", body: "oi", ...over }) as SendMessageInput;

function answerOk(messageId = "wamid.OK") {
  return vi.fn(async (...argsLocal: unknown[]) => ({
    ok: true,
    status: 200,
    json: async () => ({ success: true, data: { messageId } }),
  }));
}


function answerGoal(messageId = "wamid.M") {
  return vi.fn(async (...argsLocal: unknown[]) => ({
    ok: true,
    status: 200,
    json: async () => ({ messages: [{ id: messageId }] }),
  }));
}

afterEach(() => {
  vi.unstubAllEnvs();
  vi.unstubAllGlobals();
  credentialOfSession.token = null;
  credentialOfSession.porOrg = null;
  credentialOfSession.erro = null;
  credentialOfSession.decifravel = true;
});

describe("the stuntman's projector is discriminating (vacuity guard)", () => {
  it("column outside the select is not enough — without this, every case below would pass by accident", () => {
    const row = conversationComplete({ providerConversationId: THREAD });
    expect(projetar(row, "id, group_chat_id, provider_conversation_id")).toHaveProperty(
      "provider_conversation_id",
    );
    expect(projetar(row, "id, group_chat_id")).not.toHaveProperty("provider_conversation_id");
  });

  it("the contact embed requests `wa_lid` — without it, the @lid contact loses correlation", async () => {
    vi.stubEnv("ZERNIO_ACCOUNT_ID", ACCOUNT);
    vi.stubEnv("ZERNIO_API_KEY", "sk_env");
    vi.stubGlobal("fetch", answerOk("wamid.LID"));
    const { supabase, estado: state } = doubleOf(conversationComplete({ providerConversationId: THREAD }));
    await sendMessageHandler(supabase, ctx, text());
    expect(state.selects.length, "guarda de vacuidade: o handler consultou a conversa").toBeGreaterThan(0);
    expect(state.selects.every((sel) => colunasDoEmbed(sel, "contacts").includes("wa_lid"))).toBe(
      true,
    );
  });

  it("embed enters by NAME, as PostgREST returns", () => {
    expect(colunasDoSelect("id, contacts:contact_id(phone_number, wa_identity), status")).toEqual([
      "id",
      "contacts",
      "status",
    ]);
  });
});

describe("the provider thread traverses the three links until the transport", () => {
  it("with a thread in the conversation, it addresses the shipment — and the phone DOES NOT", async () => {
    vi.stubEnv("ZERNIO_ACCOUNT_ID", ACCOUNT);
    vi.stubEnv("ZERNIO_API_KEY", "sk_env");
    const fetchMock = answerOk("wamid.THREAD");
    vi.stubGlobal("fetch", fetchMock);

    const { supabase, estado: state } = doubleOf(conversationComplete({ providerConversationId: THREAD }));
    const msg = await sendMessageHandler(supabase, ctx, text());

    expect(msg.status).toBe("sent");
    expect(msg.external_id).toBe("wamid.THREAD");
    const url = String(fetchMock.mock.calls[0]?.[0] ?? "");
    expect(url).toContain(THREAD);

    expect(url).not.toContain("595991733685");


    expect(state.selects.every((s) => colunasDoSelect(s).includes("provider_conversation_id"))).toBe(
      true,
    );
  });

  it("media goes through the SAME thread — both call sites, not just the text one", async () => {
    vi.stubEnv("ZERNIO_ACCOUNT_ID", ACCOUNT);
    vi.stubEnv("ZERNIO_API_KEY", "sk_env");
    const fetchMock = answerOk("wamid.MEDIA");
    vi.stubGlobal("fetch", fetchMock);

    const { supabase } = doubleOf(conversationComplete({ providerConversationId: THREAD }));
    const msg = await sendMessageHandler(
      supabase,
      ctx,
      text({
        type: "image",
        body: undefined,
        media_storage_path: `${ORG}/${CONV}/a.jpg`,
        media_mime: "image/jpeg",
      }),
    );

    expect(msg.status).toBe("sent");
    expect(String(fetchMock.mock.calls[0]?.[0] ?? "")).toContain(THREAD);

    const body = JSON.parse(
      String((fetchMock.mock.calls[0]?.[1] as RequestInit | undefined)?.body ?? "{}"),
    ) as Record<string, unknown>;
    expect(body.attachmentUrl).toBe("https://signed.example/a.jpg");
    expect(body.attachmentType).toBe("image");
  });

  it("no thread: failed with named reason — never `sending` nor `queued`", async () => {
    vi.stubEnv("ZERNIO_ACCOUNT_ID", ACCOUNT);
    vi.stubEnv("ZERNIO_API_KEY", "sk_env");
    const fetchMock = vi.fn();
    vi.stubGlobal("fetch", fetchMock);

    const { supabase } = doubleOf(conversationComplete({ providerConversationId: null }));
    const msg = await sendMessageHandler(supabase, ctx, text());

    expect(msg.status).toBe("failed");
    expect(msg.error_code).toBe("zernio_error");
    expect(String(msg.error_message)).toMatch(/zernio_no_conversation/);
    expect(fetchMock).not.toHaveBeenCalled();
  });

  it("the QR channel is not affected by the new field — it derives the contact destination", async () => {
    vi.stubEnv("WAHA_API_BASE_URL", "http://localhost:3030");
    vi.stubEnv("WAHA_API_KEY", "hash123");
    const fetchMock = vi.fn(async () => Response.json({ key: { id: "TEXT1" } }));
    vi.stubGlobal("fetch", fetchMock);

    const { supabase } = doubleOf(
      conversationComplete({ provider: "waha", providerConversationId: null }),
    );
    const msg = await sendMessageHandler(supabase, ctx, text());

    expect(msg.status).toBe("sent");
    expect(msg.external_id).toBe("TEXT1");
  });
});

describe("no outcome says `sent` without anything having come out", () => {
  it("INCOMPLETE env credential cannot turn `sent` with zero network calls", async () => {
    vi.stubEnv("ZERNIO_API_KEY", "sk_env");
    vi.stubEnv("ZERNIO_ACCOUNT_ID", "");
    const fetchMock = vi.fn();
    vi.stubGlobal("fetch", fetchMock);

    const { supabase } = doubleOf(conversationComplete({ providerConversationId: THREAD }));
    const msg = await sendMessageHandler(supabase, ctx, text());

    expect(fetchMock).not.toHaveBeenCalled();
    expect(msg.status).not.toBe("sent");
  });

  it("CONTROL: the official channel, with an equally incomplete env, is `queued`", async () => {
    vi.stubEnv("META_PHONE_NUMBER_ID", "");
    vi.stubEnv("META_SYSTEM_USER_TOKEN", "tok");
    const fetchMock = vi.fn();
    vi.stubGlobal("fetch", fetchMock);

    const { supabase } = doubleOf(conversationComplete({ provider: "meta_cloud" }));
    const msg = await sendMessageHandler(supabase, ctx, text());

    expect(msg.status).toBe("queued");
    expect((msg.metadata as Record<string, unknown>).queued_reason).toBe("meta_not_configured");
    expect(fetchMock).not.toHaveBeenCalled();
  });

  it("the MODEL comes out through the conversation channel — not through the Goal number", async () => {
    vi.stubEnv("ZERNIO_API_KEY", "k");
    vi.stubEnv("ZERNIO_ACCOUNT_ID", ACCOUNT);
    vi.stubEnv("META_PHONE_NUMBER_ID", "111");
    vi.stubEnv("META_SYSTEM_USER_TOKEN", "tok-meta");
    const fetchMock = answerOk("wamid.TPL");
    vi.stubGlobal("fetch", fetchMock);

    const { supabase } = doubleOf(conversationComplete({ providerConversationId: THREAD }));
    await sendMessageHandler(
      supabase,
      ctx,
      text({ type: "template", body: undefined, template_name: "cuenta_activa", template_language: "es" }),
    );

    const urls = fetchMock.mock.calls.map((c) => String(c[0]));
    expect(urls.join(" "), "o modelo saiu pela Graph API da Meta").not.toMatch(/graph\.facebook\.com/);
    expect(urls.join(" ")).toMatch(/zernio/);
  });

  it("without any credentials: `queued` with the reason for the channel, and nothing on the network", async () => {
    vi.stubEnv("ZERNIO_API_KEY", "");
    vi.stubEnv("ZERNIO_ACCOUNT_ID", "");
    const fetchMock = vi.fn();
    vi.stubGlobal("fetch", fetchMock);

    const { supabase } = doubleOf(conversationComplete({ providerConversationId: THREAD }));
    const msg = await sendMessageHandler(supabase, ctx, text());

    expect(msg.status).toBe("queued");
    expect((msg.metadata as Record<string, unknown>).queued_reason).toBe("zernio_not_configured");
    expect(fetchMock).not.toHaveBeenCalled();
  });
});

describe("official channel connected by TELA — the session credential dictates (#674)", () => {
  it("valid session WITHOUT environment: the SAI message, with the session token", async () => {
    credentialOfSession.token = "tok-da-sessao";
    const fetchMock = answerGoal("wamid.M1");
    vi.stubGlobal("fetch", fetchMock);

    const { supabase } = doubleOf(conversationComplete({ provider: "meta_cloud" }));
    const msg = await sendMessageHandler(supabase, ctx, text());

    expect(msg.status).toBe("sent");
    expect(msg.external_id).toBe("wamid.M1");
    const [url, init] = fetchMock.mock.calls[0]!;
    expect(String(url)).toContain("/1103328999528818/messages");
    expect((init as { headers: Record<string, string> }).headers.Authorization).toBe("Bearer tok-da-sessao");
  });

  it("session missing and no environment: `queued` with `meta_not_configured`, nothing on the network", async () => {
    const fetchMock = vi.fn();
    vi.stubGlobal("fetch", fetchMock);

    const { supabase } = doubleOf(conversationComplete({ provider: "meta_cloud" }));
    const msg = await sendMessageHandler(supabase, ctx, text());

    expect(msg.status).toBe("queued");
    expect((msg.metadata as Record<string, unknown>).queued_reason).toBe("meta_not_configured");
    expect(fetchMock).not.toHaveBeenCalled();
  });

  it("QUERY failure closes the action with the code — does not swallow at `sent`", async () => {

    credentialOfSession.erro = { code: "PGRST116", message: "duas linhas casaram" };
    const fetchMock = vi.fn();
    vi.stubGlobal("fetch", fetchMock);

    const { supabase } = doubleOf(conversationComplete({ provider: "meta_cloud" }));
    const msg = await sendMessageHandler(supabase, ctx, text());

    expect(msg.status).toBe("failed");
    expect(msg.error_code).toBe("meta_error");
    expect(String(msg.error_message)).toMatch(/meta_creds_lookup_failed/);
    expect(fetchMock).not.toHaveBeenCalled();
  });

  it("decryption that fails and no env: `queued` — unconnected channel is recoverable", async () => {
    credentialOfSession.token = "cifrado-existe";
    credentialOfSession.decifravel = false;
    const fetchMock = vi.fn();
    vi.stubGlobal("fetch", fetchMock);

    const { supabase } = doubleOf(conversationComplete({ provider: "meta_cloud" }));
    const msg = await sendMessageHandler(supabase, ctx, text());

    expect(msg.status).toBe("queued");
    expect((msg.metadata as Record<string, unknown>).queued_reason).toBe("meta_not_configured");
    expect(fetchMock).not.toHaveBeenCalled();
  });

  it("ARCHIVED session: `failed` with `channel_archived`, without consulting credentials", async () => {
    credentialOfSession.token = "tok-que-nao-deve-ser-usado";
    const fetchMock = vi.fn();
    vi.stubGlobal("fetch", fetchMock);

    const { supabase } = doubleOf(
      conversationComplete({ provider: "meta_cloud", archivedAt: "2026-08-01T00:00:00.000Z" }),
    );
    const msg = await sendMessageHandler(supabase, ctx, text());

    expect(msg.status).toBe("failed");
    expect(msg.error_code).toBe("channel_archived");
    expect(fetchMock).not.toHaveBeenCalled();
  });

  it("two organizations: each shipment leaves with YOUR tenant's token", async () => {
    const OTHER = "99999999-9999-4999-8999-999999999999";
    credentialOfSession.porOrg = {
      [`${ORG}|1103328999528818`]: { cifrado: "\\xaa", token: "tok-A" },
      [`${OTHER}|1103328999528818`]: { cifrado: "\\xbb", token: "tok-B" },
    };
    const fetchMock = answerGoal("wamid.T");
    vi.stubGlobal("fetch", fetchMock);

    const { supabase: sb } = doubleOf(conversationComplete({ provider: "meta_cloud" }));
    await sendMessageHandler(sb, ctx, text());
    const { supabase: sbB } = doubleOf(conversationComplete({ provider: "meta_cloud" }));
    await sendMessageHandler(sbB, { ...ctx, organization_id: OTHER }, text());

    const auth = fetchMock.mock.calls.map(
      (c) => (c[1] as { headers: Record<string, string> }).headers.Authorization,
    );
    expect(auth).toEqual(["Bearer tok-A", "Bearer tok-B"]);
  });
});

describe("the official channel MODEL comes out through the session credential, not through the .env (#863)", () => {
  const NUMBER_OF_SESSION = "1103328999528818";
  const NUMBER_DO_ENV = "999000999000";

  const mirror: Row = {
    name: "boas_vindas",
    language: "pt_BR",
    status: "APPROVED",
    contract_hash: "hash-do-espelho",
    components: [{ type: "BODY", text: "Olá, {{1}}! Seu atendimento está aberto." }],
  };

  it("credential only in the session and .env with another number: Graph receives the SESSION number and token", async () => {
    credentialOfSession.porOrg = {
      [`${ORG}|${NUMBER_OF_SESSION}`]: { cifrado: "\\xsessao", token: "tok-da-sessao" },
    };
    vi.stubEnv("META_PHONE_NUMBER_ID", NUMBER_DO_ENV);
    vi.stubEnv("META_SYSTEM_USER_TOKEN", "tok-do-env");
    const fetchMock = answerGoal("wamid.MODELO");
    vi.stubGlobal("fetch", fetchMock);

    const { supabase } = doubleOf(conversationComplete({ provider: "meta_cloud" }), mirror);
    const msg = await sendMessageHandler(
      supabase,
      ctx,
      text({
        type: "template",
        body: undefined,
        template_name: "boas_vindas",
        template_language: "pt_BR",
        template_values: { "1": "Ana" },
      }),
    );

    expect(msg.status).toBe("sent");
    expect(msg.external_id).toBe("wamid.MODELO");
    expect(fetchMock).toHaveBeenCalledTimes(1);
    const [url, init] = fetchMock.mock.calls[0] as [string, RequestInit & { headers: Record<string, string> }];
    expect(String(url)).toContain(`/${NUMBER_OF_SESSION}/messages`);
    expect(String(url)).not.toContain(NUMBER_DO_ENV);
    expect(init.headers.Authorization).toBe("Bearer tok-da-sessao");

    expect(JSON.parse(String(init.body))).toMatchObject({
      type: "template",
      template: { name: "boas_vindas", language: { code: "pt_BR" } },
    });
  });
});

describe("the model sent engraves the buttons that the customer received", () => {
  const mirrorWithButtons: Row = {
    name: "confirmacao_de_entrega",
    language: "pt_BR",
    status: "APPROVED",
    contract_hash: "",
    components: [
      { type: "BODY", text: "Olá! Seu pedido sai hoje para entrega." },
      {
        type: "BUTTONS",
        buttons: [
          { type: "QUICK_REPLY", text: "Sim, confirmo" },
          { type: "QUICK_REPLY", text: "Quero mudar algo" },
        ],
      },
    ],
  };
  const template = (over: Partial<SendMessageInput> = {}) =>
    text({
      type: "template",
      body: "Olá! Seu pedido sai hoje para entrega.",
      template_name: "confirmacao_de_entrega",
      template_language: "pt_BR",
      ...over,
    });

  function prepareChannel() {
    vi.stubEnv("ZERNIO_API_KEY", "k");
    vi.stubEnv("ZERNIO_ACCOUNT_ID", ACCOUNT);
    vi.stubGlobal("fetch", answerOk("wamid.TPL"));
  }

  it("⭐ the line is born with the button texts, in the order of definition", async () => {
    prepareChannel();
    const { supabase, estado: state } = doubleOf(conversationComplete({ providerConversationId: THREAD }), mirrorWithButtons);
    await sendMessageHandler(supabase, ctx, template());
    expect((state.message?.metadata as Record<string, unknown>).template_buttons).toEqual([
      "Sim, confirmo",
      "Quero mudar algo",
    ]);
  });

  it("buttons sent by the API client are discarded — only the definition speaks", async () => {
    prepareChannel();
    const { supabase, estado: state } = doubleOf(conversationComplete({ providerConversationId: THREAD }), mirrorWithButtons);
    await sendMessageHandler(supabase, ctx, template({ metadata: { template_buttons: ["Botão forjado"], origem: "x" } }));
    const metadata = state.message?.metadata as Record<string, unknown>;
    expect(metadata.template_buttons).toEqual(["Sim, confirmo", "Quero mudar algo"]);
    expect(metadata.origem).toBe("x");
  });

  it("without mirror (or model without buttons): nothing engraved, and shipping continues", async () => {
    prepareChannel();
    const { supabase, estado: state } = doubleOf(conversationComplete({ providerConversationId: THREAD }));
    const msg = await sendMessageHandler(supabase, ctx, template());
    expect(msg.status).toBe("sent");
    expect(state.message?.metadata).not.toHaveProperty("template_buttons");
  });

  it("Ordinary text does not record buttons — not even the ones sent by the API client", async () => {
    prepareChannel();
    const { supabase, estado: state } = doubleOf(conversationComplete({ providerConversationId: THREAD }), mirrorWithButtons);
    await sendMessageHandler(supabase, ctx, text({ metadata: { template_buttons: ["Botão forjado"] } }));
    expect(state.message?.metadata).not.toHaveProperty("template_buttons");
  });
});
