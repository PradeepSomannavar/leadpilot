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
const CONTA = "6a3572a15f7d1751ab117832";
const THREAD = "6a76a2dc4b8fe115e5f6c300";

const credencialDaSessao: {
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
      const filtros: Record<string, unknown> = {};
      const alvo: Record<string, unknown> = {
        maybeSingle: async () => {
          if (credencialDaSessao.erro) return { data: null, error: credencialDaSessao.erro };
          const chave = `${filtros.organization_id ?? ""}|${filtros.meta_phone_number_id ?? ""}`;
          const daOrg = credencialDaSessao.porOrg?.[chave];
          const cifrado = credencialDaSessao.porOrg
            ? (daOrg?.cifrado ?? null)
            : credencialDaSessao.token
              ? "\\xdeadbeef"
              : null;
          return {
            data: cifrado
              ? {
                  meta_phone_number_id: String(filtros.meta_phone_number_id ?? "pn"),
                  meta_token_encrypted: cifrado,
                }
              : null,
            error: null,
          };
        },
      };
      alvo.select = () => alvo;
      alvo.eq = (col: string, val: unknown) => {
        filtros[col] = val;
        return alvo;
      };
      alvo.is = () => alvo;
      return alvo;
    },
    rpc: async (nome: string, args: { ciphertext?: string }) => {
      if (nome !== "fn_decrypt_oauth" || !credencialDaSessao.decifravel) {
        return { data: null, error: null };
      }
      const cifrado = String(args?.ciphertext ?? "");
      const daOrg = Object.values(credencialDaSessao.porOrg ?? {}).find((s) => s.cifrado === cifrado);
      return {
        data: daOrg?.token ?? (credencialDaSessao.porOrg ? null : credencialDaSessao.token),
        error: null,
      };
    },
  }),
}));
vi.mock("@/lib/audit", () => ({ audit: vi.fn(async () => {}) }));

type Row = Record<string, unknown>;



interface Forma {
  providerConversationId?: string | null;
  provider?: string;
  /** Canal excluído pela tela (migration 0106) — comporta o ramo `channel_archived`. */
  archivedAt?: string | null;
}

function conversaCompleta(forma: Forma = {}): Row {
  const provider = forma.provider ?? "zernio";
  return {
    id: CONV,
    organization_id: ORG,
    contact_id: CONTACT,
    channel_session_id: SESSION,
    is_group: false,
    group_chat_id: null,
    provider_conversation_id: forma.providerConversationId ?? null,
    contacts: { phone_number: "+595991733685", wa_identity: null, wa_lid: "999888", is_blocked: false },
    channel_sessions: {
      provider,
      waha_session_name: provider === "waha" ? "default" : null,
      meta_phone_number_id: provider === "meta_cloud" ? "1103328999528818" : null,
      zernio_account_id: provider === "zernio" ? CONTA : null,
      status: "WORKING",
      archived_at: forma.archivedAt ?? null,
    },
  };
}

function dubleDe(linhaCompleta: Row, espelhoDoModelo: Row | null = null) {
  const { supabase, capturas } = criarDubleDoHandler({
    conversation: linhaCompleta,
    templateRow: espelhoDoModelo,
    projetarConversa: true,
  });
  const estado = {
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
  return { supabase, estado };
}

const ctx: HandlerCtx = {
  organization_id: ORG,
  actor: { type: "user", id: USER },
  requestId: "req-1",
};
const texto = (over: Partial<SendMessageInput> = {}): SendMessageInput =>
  ({ conversation_id: CONV, type: "text", body: "oi", ...over }) as SendMessageInput;

function respostaOk(messageId = "wamid.OK") {
  return vi.fn(async (..._args: unknown[]) => ({
    ok: true,
    status: 200,
    json: async () => ({ success: true, data: { messageId } }),
  }));
}

/** Resposta da Graph API (canal oficial): o id vem em `messages[0].id`. */
function respostaMeta(messageId = "wamid.M") {
  return vi.fn(async (..._args: unknown[]) => ({
    ok: true,
    status: 200,
    json: async () => ({ messages: [{ id: messageId }] }),
  }));
}

afterEach(() => {
  vi.unstubAllEnvs();
  vi.unstubAllGlobals();
  credencialDaSessao.token = null;
  credencialDaSessao.porOrg = null;
  credencialDaSessao.erro = null;
  credencialDaSessao.decifravel = true;
});

describe("o projetor do dublê é discriminante (guarda de vacuidade)", () => {
  it("coluna fora do select não chega — sem isto, todo caso abaixo passaria por acidente", () => {
    const linha = conversaCompleta({ providerConversationId: THREAD });
    expect(projetar(linha, "id, group_chat_id, provider_conversation_id")).toHaveProperty(
      "provider_conversation_id",
    );
    expect(projetar(linha, "id, group_chat_id")).not.toHaveProperty("provider_conversation_id");
  });

  it("o embed de contatos pede `wa_lid` — sem ele o contato @lid perde a correlação", async () => {
    vi.stubEnv("ZERNIO_ACCOUNT_ID", CONTA);
    vi.stubEnv("ZERNIO_API_KEY", "sk_env");
    vi.stubGlobal("fetch", respostaOk("wamid.LID"));
    const { supabase, estado } = dubleDe(conversaCompleta({ providerConversationId: THREAD }));
    await sendMessageHandler(supabase, ctx, texto());
    expect(estado.selects.length, "guarda de vacuidade: o handler consultou a conversa").toBeGreaterThan(0);
    expect(estado.selects.every((sel) => colunasDoEmbed(sel, "contacts").includes("wa_lid"))).toBe(
      true,
    );
  });

  it("embed entra pelo APELIDO, como o PostgREST devolve", () => {
    expect(colunasDoSelect("id, contacts:contact_id(phone_number, wa_identity), status")).toEqual([
      "id",
      "contacts",
      "status",
    ]);
  });
});

describe("a thread do provider atravessa os três elos até o transporte", () => {
  it("com thread na conversa, ela endereça o envio — e o telefone NÃO", async () => {
    vi.stubEnv("ZERNIO_ACCOUNT_ID", CONTA);
    vi.stubEnv("ZERNIO_API_KEY", "sk_env");
    const fetchMock = respostaOk("wamid.THREAD");
    vi.stubGlobal("fetch", fetchMock);

    const { supabase, estado } = dubleDe(conversaCompleta({ providerConversationId: THREAD }));
    const msg = await sendMessageHandler(supabase, ctx, texto());

    expect(msg.status).toBe("sent");
    expect(msg.external_id).toBe("wamid.THREAD");
    const url = String(fetchMock.mock.calls[0]?.[0] ?? "");
    expect(url).toContain(THREAD);
    // O telefone identifica o contato, não endereça este envio.
    expect(url).not.toContain("595991733685");
    // E a coluna foi de fato PEDIDA — a prova de que o elo existe, sem depender
    // de onde ela aparece na string.
    expect(estado.selects.every((s) => colunasDoSelect(s).includes("provider_conversation_id"))).toBe(
      true,
    );
  });

  it("mídia passa pela MESMA thread — os dois call sites, não só o de texto", async () => {
    vi.stubEnv("ZERNIO_ACCOUNT_ID", CONTA);
    vi.stubEnv("ZERNIO_API_KEY", "sk_env");
    const fetchMock = respostaOk("wamid.MEDIA");
    vi.stubGlobal("fetch", fetchMock);

    const { supabase } = dubleDe(conversaCompleta({ providerConversationId: THREAD }));
    const msg = await sendMessageHandler(
      supabase,
      ctx,
      texto({
        type: "image",
        body: undefined,
        media_storage_path: `${ORG}/${CONV}/a.jpg`,
        media_mime: "image/jpeg",
      }),
    );

    expect(msg.status).toBe("sent");
    expect(String(fetchMock.mock.calls[0]?.[0] ?? "")).toContain(THREAD);
    // Prova de que foi o ramo de MÍDIA: a URL assinada do Storage viaja no corpo.
    const corpo = JSON.parse(
      String((fetchMock.mock.calls[0]?.[1] as RequestInit | undefined)?.body ?? "{}"),
    ) as Record<string, unknown>;
    expect(corpo.attachmentUrl).toBe("https://signed.example/a.jpg");
    expect(corpo.attachmentType).toBe("image");
  });

  it("sem thread: failed com o motivo nomeado — nunca `sending` nem `queued`", async () => {
    vi.stubEnv("ZERNIO_ACCOUNT_ID", CONTA);
    vi.stubEnv("ZERNIO_API_KEY", "sk_env");
    const fetchMock = vi.fn();
    vi.stubGlobal("fetch", fetchMock);

    const { supabase } = dubleDe(conversaCompleta({ providerConversationId: null }));
    const msg = await sendMessageHandler(supabase, ctx, texto());

    expect(msg.status).toBe("failed");
    expect(msg.error_code).toBe("zernio_error");
    expect(String(msg.error_message)).toMatch(/zernio_no_conversation/);
    expect(fetchMock).not.toHaveBeenCalled();
  });

  it("o canal por QR não é afetado pelo campo novo — ele deriva o destino do contato", async () => {
    vi.stubEnv("WAHA_API_BASE_URL", "http://localhost:3030");
    vi.stubEnv("WAHA_API_KEY", "hash123");
    const fetchMock = vi.fn(async () => Response.json({ key: { id: "TEXT1" } }));
    vi.stubGlobal("fetch", fetchMock);

    const { supabase } = dubleDe(
      conversaCompleta({ provider: "waha", providerConversationId: null }),
    );
    const msg = await sendMessageHandler(supabase, ctx, texto());

    expect(msg.status).toBe("sent");
    expect(msg.external_id).toBe("TEXT1");
  });
});

describe("nenhum desfecho diz `sent` sem nada ter saído", () => {
  it("credencial de env INCOMPLETA não pode virar `sent` com zero chamadas de rede", async () => {
    vi.stubEnv("ZERNIO_API_KEY", "sk_env");
    vi.stubEnv("ZERNIO_ACCOUNT_ID", "");
    const fetchMock = vi.fn();
    vi.stubGlobal("fetch", fetchMock);

    const { supabase } = dubleDe(conversaCompleta({ providerConversationId: THREAD }));
    const msg = await sendMessageHandler(supabase, ctx, texto());

    expect(fetchMock).not.toHaveBeenCalled();
    expect(msg.status).not.toBe("sent");
  });

  it("CONTROLE: o canal oficial, com env igualmente incompleto, fica `queued`", async () => {
    vi.stubEnv("META_PHONE_NUMBER_ID", "");
    vi.stubEnv("META_SYSTEM_USER_TOKEN", "tok");
    const fetchMock = vi.fn();
    vi.stubGlobal("fetch", fetchMock);

    const { supabase } = dubleDe(conversaCompleta({ provider: "meta_cloud" }));
    const msg = await sendMessageHandler(supabase, ctx, texto());

    expect(msg.status).toBe("queued");
    expect((msg.metadata as Record<string, unknown>).queued_reason).toBe("meta_not_configured");
    expect(fetchMock).not.toHaveBeenCalled();
  });

  it("o MODELO sai pelo canal da conversa — não pelo número da Meta", async () => {
    vi.stubEnv("ZERNIO_API_KEY", "k");
    vi.stubEnv("ZERNIO_ACCOUNT_ID", CONTA);
    vi.stubEnv("META_PHONE_NUMBER_ID", "111");
    vi.stubEnv("META_SYSTEM_USER_TOKEN", "tok-meta");
    const fetchMock = respostaOk("wamid.TPL");
    vi.stubGlobal("fetch", fetchMock);

    const { supabase } = dubleDe(conversaCompleta({ providerConversationId: THREAD }));
    await sendMessageHandler(
      supabase,
      ctx,
      texto({ type: "template", body: undefined, template_name: "cuenta_activa", template_language: "es" }),
    );

    const urls = fetchMock.mock.calls.map((c) => String(c[0]));
    expect(urls.join(" "), "o modelo saiu pela Graph API da Meta").not.toMatch(/graph\.facebook\.com/);
    expect(urls.join(" ")).toMatch(/zernio/);
  });

  it("sem nenhuma credencial: `queued` com o motivo do canal, e nada pela rede", async () => {
    vi.stubEnv("ZERNIO_API_KEY", "");
    vi.stubEnv("ZERNIO_ACCOUNT_ID", "");
    const fetchMock = vi.fn();
    vi.stubGlobal("fetch", fetchMock);

    const { supabase } = dubleDe(conversaCompleta({ providerConversationId: THREAD }));
    const msg = await sendMessageHandler(supabase, ctx, texto());

    expect(msg.status).toBe("queued");
    expect((msg.metadata as Record<string, unknown>).queued_reason).toBe("zernio_not_configured");
    expect(fetchMock).not.toHaveBeenCalled();
  });
});

describe("canal oficial conectado pela TELA — a credencial da sessão manda (#674)", () => {
  it("sessão válida SEM ambiente: a mensagem SAI, com o token da sessão", async () => {
    credencialDaSessao.token = "tok-da-sessao";
    const fetchMock = respostaMeta("wamid.M1");
    vi.stubGlobal("fetch", fetchMock);

    const { supabase } = dubleDe(conversaCompleta({ provider: "meta_cloud" }));
    const msg = await sendMessageHandler(supabase, ctx, texto());

    expect(msg.status).toBe("sent");
    expect(msg.external_id).toBe("wamid.M1");
    const [url, init] = fetchMock.mock.calls[0]!;
    expect(String(url)).toContain("/1103328999528818/messages");
    expect((init as { headers: Record<string, string> }).headers.Authorization).toBe("Bearer tok-da-sessao");
  });

  it("sessão ausente e sem ambiente: `queued` com `meta_not_configured`, nada na rede", async () => {
    const fetchMock = vi.fn();
    vi.stubGlobal("fetch", fetchMock);

    const { supabase } = dubleDe(conversaCompleta({ provider: "meta_cloud" }));
    const msg = await sendMessageHandler(supabase, ctx, texto());

    expect(msg.status).toBe("queued");
    expect((msg.metadata as Record<string, unknown>).queued_reason).toBe("meta_not_configured");
    expect(fetchMock).not.toHaveBeenCalled();
  });

  it("falha de CONSULTA fecha a ação com o código — não engole em `sent`", async () => {
    // Doutrina da #236: resolução que falha fecha a ação e abre a informação.
    credencialDaSessao.erro = { code: "PGRST116", message: "duas linhas casaram" };
    const fetchMock = vi.fn();
    vi.stubGlobal("fetch", fetchMock);

    const { supabase } = dubleDe(conversaCompleta({ provider: "meta_cloud" }));
    const msg = await sendMessageHandler(supabase, ctx, texto());

    expect(msg.status).toBe("failed");
    expect(msg.error_code).toBe("meta_error");
    expect(String(msg.error_message)).toMatch(/meta_creds_lookup_failed/);
    expect(fetchMock).not.toHaveBeenCalled();
  });

  it("decifragem que falha e sem env: `queued` — canal não conectado é recuperável", async () => {
    credencialDaSessao.token = "cifrado-existe";
    credencialDaSessao.decifravel = false;
    const fetchMock = vi.fn();
    vi.stubGlobal("fetch", fetchMock);

    const { supabase } = dubleDe(conversaCompleta({ provider: "meta_cloud" }));
    const msg = await sendMessageHandler(supabase, ctx, texto());

    expect(msg.status).toBe("queued");
    expect((msg.metadata as Record<string, unknown>).queued_reason).toBe("meta_not_configured");
    expect(fetchMock).not.toHaveBeenCalled();
  });

  it("sessão ARQUIVADA: `failed` com `channel_archived`, sem consultar credencial", async () => {
    credencialDaSessao.token = "tok-que-nao-deve-ser-usado";
    const fetchMock = vi.fn();
    vi.stubGlobal("fetch", fetchMock);

    const { supabase } = dubleDe(
      conversaCompleta({ provider: "meta_cloud", archivedAt: "2026-08-01T00:00:00.000Z" }),
    );
    const msg = await sendMessageHandler(supabase, ctx, texto());

    expect(msg.status).toBe("failed");
    expect(msg.error_code).toBe("channel_archived");
    expect(fetchMock).not.toHaveBeenCalled();
  });

  it("duas organizações: cada envio sai com o token do SEU tenant", async () => {
    const OUTRA = "99999999-9999-4999-8999-999999999999";
    credencialDaSessao.porOrg = {
      [`${ORG}|1103328999528818`]: { cifrado: "\\xaa", token: "tok-A" },
      [`${OUTRA}|1103328999528818`]: { cifrado: "\\xbb", token: "tok-B" },
    };
    const fetchMock = respostaMeta("wamid.T");
    vi.stubGlobal("fetch", fetchMock);

    const { supabase: sbA } = dubleDe(conversaCompleta({ provider: "meta_cloud" }));
    await sendMessageHandler(sbA, ctx, texto());
    const { supabase: sbB } = dubleDe(conversaCompleta({ provider: "meta_cloud" }));
    await sendMessageHandler(sbB, { ...ctx, organization_id: OUTRA }, texto());

    const auth = fetchMock.mock.calls.map(
      (c) => (c[1] as { headers: Record<string, string> }).headers.Authorization,
    );
    expect(auth).toEqual(["Bearer tok-A", "Bearer tok-B"]);
  });
});

describe("o MODELO do canal oficial sai pela credencial da sessão, não pelo .env (#863)", () => {
  const NUMERO_DA_SESSAO = "1103328999528818";
  const NUMERO_DO_ENV = "999000999000";

  const espelho: Row = {
    name: "boas_vindas",
    language: "pt_BR",
    status: "APPROVED",
    contract_hash: "hash-do-espelho",
    components: [{ type: "BODY", text: "Olá, {{1}}! Seu atendimento está aberto." }],
  };

  it("credencial só na sessão e .env com outro número: a Graph recebe o número e o token da SESSÃO", async () => {
    credencialDaSessao.porOrg = {
      [`${ORG}|${NUMERO_DA_SESSAO}`]: { cifrado: "\\xsessao", token: "tok-da-sessao" },
    };
    vi.stubEnv("META_PHONE_NUMBER_ID", NUMERO_DO_ENV);
    vi.stubEnv("META_SYSTEM_USER_TOKEN", "tok-do-env");
    const fetchMock = respostaMeta("wamid.MODELO");
    vi.stubGlobal("fetch", fetchMock);

    const { supabase } = dubleDe(conversaCompleta({ provider: "meta_cloud" }), espelho);
    const msg = await sendMessageHandler(
      supabase,
      ctx,
      texto({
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
    expect(String(url)).toContain(`/${NUMERO_DA_SESSAO}/messages`);
    expect(String(url)).not.toContain(NUMERO_DO_ENV);
    expect(init.headers.Authorization).toBe("Bearer tok-da-sessao");
    // Guarda de vacuidade: foi o MODELO que saiu, não um texto por outro ramo.
    expect(JSON.parse(String(init.body))).toMatchObject({
      type: "template",
      template: { name: "boas_vindas", language: { code: "pt_BR" } },
    });
  });
});

describe("o modelo enviado grava os botões que o cliente recebeu", () => {
  const espelhoComBotoes: Row = {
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
  const modelo = (over: Partial<SendMessageInput> = {}) =>
    texto({
      type: "template",
      body: "Olá! Seu pedido sai hoje para entrega.",
      template_name: "confirmacao_de_entrega",
      template_language: "pt_BR",
      ...over,
    });

  function prepararCanal() {
    vi.stubEnv("ZERNIO_API_KEY", "k");
    vi.stubEnv("ZERNIO_ACCOUNT_ID", CONTA);
    vi.stubGlobal("fetch", respostaOk("wamid.TPL"));
  }

  it("⭐ a linha nasce com os textos dos botões, na ordem da definição", async () => {
    prepararCanal();
    const { supabase, estado } = dubleDe(conversaCompleta({ providerConversationId: THREAD }), espelhoComBotoes);
    await sendMessageHandler(supabase, ctx, modelo());
    expect((estado.message?.metadata as Record<string, unknown>).template_buttons).toEqual([
      "Sim, confirmo",
      "Quero mudar algo",
    ]);
  });

  it("botões mandados pelo cliente da API são descartados — só a definição fala", async () => {
    prepararCanal();
    const { supabase, estado } = dubleDe(conversaCompleta({ providerConversationId: THREAD }), espelhoComBotoes);
    await sendMessageHandler(supabase, ctx, modelo({ metadata: { template_buttons: ["Botão forjado"], origem: "x" } }));
    const metadata = estado.message?.metadata as Record<string, unknown>;
    expect(metadata.template_buttons).toEqual(["Sim, confirmo", "Quero mudar algo"]);
    expect(metadata.origem).toBe("x");
  });

  it("sem espelho (ou modelo sem botões): nada gravado, e o envio segue", async () => {
    prepararCanal();
    const { supabase, estado } = dubleDe(conversaCompleta({ providerConversationId: THREAD }));
    const msg = await sendMessageHandler(supabase, ctx, modelo());
    expect(msg.status).toBe("sent");
    expect(estado.message?.metadata).not.toHaveProperty("template_buttons");
  });

  it("texto comum não grava botões — nem os que o cliente da API mandou", async () => {
    prepararCanal();
    const { supabase, estado } = dubleDe(conversaCompleta({ providerConversationId: THREAD }), espelhoComBotoes);
    await sendMessageHandler(supabase, ctx, texto({ metadata: { template_buttons: ["Botão forjado"] } }));
    expect(estado.message?.metadata).not.toHaveProperty("template_buttons");
  });
});
