import { createHmac } from "node:crypto";

import type { SupabaseClient } from "@supabase/supabase-js";
import { beforeEach, describe, expect, it, vi } from "vitest";

const state = vi.hoisted(() => ({
  rpcs: [] as Array<{ name: string; args: Record<string, unknown> }>,

  sessao: { id: "session-1", organization_id: "org-1" } as {
    id: string;
    organization_id: string;
  } | null,
  contatoExistente: null as { id: string; phone_number: string; is_anonymized?: boolean } | null,
  numeroInterno: false,
  erroContato: null as { code: string; message: string } | null,
  marcacoes: [] as Array<Record<string, unknown>>,
  pausas: [] as Array<Record<string, unknown>>,
  auditorias: [] as Array<Record<string, unknown>>,
  gravacoesDeContato: [] as Array<{ payload: Record<string, unknown>; filtros: Array<[string, unknown]> }>,
}));

vi.mock("@/lib/channels/contato-por-telefone", () => ({
  encontrarContatoPorTelefone: async () => state.contatoExistente,
  encontrarContatoPorTelefoneComAnonimizacao: async () => state.contatoExistente,
}));
vi.mock("@/lib/escalacao/numero-interno-de-aviso", () => ({
  ehNumeroInternoDeAviso: async () => state.numeroInterno,
  registrarMensagemIgnorada: async () => undefined,
}));
vi.mock("@/lib/channels/marcar-conversa", () => ({
  marcarConversaComMensagem: async (_a: unknown, args: Record<string, unknown>) => {
    state.marcacoes.push(args);
  },
}));
vi.mock("@/lib/escalacao/atendimento-manual", () => ({
  pausarIaPorAtendimentoManual: async (_a: unknown, input: Record<string, unknown>) => {
    state.pausas.push(input);
    return true;
  },
}));
vi.mock("@/lib/audit", () => ({
  audit: async (entry: Record<string, unknown>) => {
    state.auditorias.push(entry);
  },
}));

import { ingestMetaAppContactSync } from "@/lib/channels/meta/ingest";
import { parseMetaWebhook, type AppContactSyncEvent } from "@/lib/channels/meta/webhook";

function envelopeOfSync(syncs: unknown[], phoneNumberId = "phone-1") {
  return {
    object: "whatsapp_business_account",
    entry: [
      {
        id: "waba-1",
        changes: [
          {
            field: "smb_app_state_sync",
            value: {
              messaging_product: "whatsapp",
              metadata: { display_phone_number: "5511300000000", phone_number_id: phoneNumberId },
              state_sync: syncs,
            },
          },
        ],
      },
    ],
  };
}

function adminFalse(): SupabaseClient {
  const from = (table: string) => {
    if (table === "channel_sessions") {
      const chain: Record<string, unknown> = {
        select: () => chain,
        eq: () => chain,
        is: () => chain,
        maybeSingle: async () => ({ data: state.sessao, error: null }),
      };
      return chain;
    }
    if (table === "contacts") {
      return {
        update: (payload: Record<string, unknown>) => {
          const record = { payload, filtros: [] as Array<[string, unknown]> };
          state.gravacoesDeContato.push(record);
          const chain: Record<string, unknown> = {
            eq: (column: string, value: unknown) => {
              record.filtros.push([column, value]);
              return chain;
            },
            then: (ok: (v: unknown) => unknown) => ok({ data: null, error: null }),
          };
          return chain;
        },
      };
    }
    throw new Error(`tabela inesperada: ${table}`);
  };
  const rpc = async (name: string, args: Record<string, unknown>) => {
    if (name === "fn_titular_apagado_a_pedido") return { data: false, error: null };
    state.rpcs.push({ name, args });
    if (name === "fn_upsert_wa_contact") {
      return state.erroContato
        ? { data: null, error: state.erroContato }
        : { data: "contact-1", error: null };
    }
    return { data: null, error: null };
  };
  return { from, rpc } as unknown as SupabaseClient;
}

const CONTACT_APP: AppContactSyncEvent = {
  kind: "app_contact_sync",
  wabaId: "waba-1",
  phoneNumberId: "phone-1",
  phone: "5519999999999",
  name: "Ana Souza",
  action: "add",
};

beforeEach(() => {
  state.rpcs = [];
  state.sessao = { id: "session-1", organization_id: "org-1" };
  state.contatoExistente = null;
  state.numeroInterno = false;
  state.erroContato = null;
  state.marcacoes = [];
  state.pausas = [];
  state.auditorias = [];
  state.gravacoesDeContato = [];
});

describe("parser: smb_app_state_sync becomes contact event", () => {
  it("contact with full name becomes `app_contact_sync` with the number and owner of the address", () => {
    const events = parseMetaWebhook(
      envelopeOfSync([
        {
          type: "contact",
          contact: { full_name: "Ana Souza", first_name: "Ana", phone_number: "5519999999999" },
          action: "add",
          metadata: { timestamp: "1739321024" },
        },
      ]) as Parameters<typeof parseMetaWebhook>[0],
    );

    expect(events).toEqual([
      {
        kind: "app_contact_sync",
        wabaId: "waba-1",
        phoneNumberId: "phone-1",
        phone: "5519999999999",
        name: "Ana Souza",
        action: "add",
      },
    ]);
  });

  it("without `full_name` drops to `first_name`; `remove` comes without a name", () => {
    const events = parseMetaWebhook(
      envelopeOfSync([
        { type: "contact", contact: { first_name: "Ana", phone_number: "5511988887777" }, action: "add" },
        { type: "contact", contact: { phone_number: "5511977776666" }, action: "remove" },
      ]) as Parameters<typeof parseMetaWebhook>[0],
    );

    expect(events).toMatchObject([
      { name: "Ana", action: "add", phone: "5511988887777" },
      { name: null, action: "remove", phone: "5511977776666" },
    ]);
  });

  it("without `phone_number`, with another `type` or another `field` nothing becomes an event", () => {
    const withoutNumber = parseMetaWebhook(
      envelopeOfSync([{ type: "contact", contact: { full_name: "Ana" }, action: "add" }]) as Parameters<
        typeof parseMetaWebhook
      >[0],
    );
    const otherType = parseMetaWebhook(
      envelopeOfSync([{ type: "group", contact: { full_name: "Ana", phone_number: "5511999998888" } }]) as Parameters<
        typeof parseMetaWebhook
      >[0],
    );
    const otherField = {
      object: "whatsapp_business_account",
      entry: [{ id: "waba-1", changes: [{ field: "history", value: { history: [{ id: "wamid.X" }] } }] }],
    };

    expect(withoutNumber).toEqual([]);
    expect(otherType).toEqual([]);
    expect(parseMetaWebhook(otherField as Parameters<typeof parseMetaWebhook>[0])).toEqual([]);
  });
});

describe("app contact ingestion", () => {
  it("records the contact with the cell phone name in the team field and DOES NOT touch the message, conversation or AI", async () => {
    const r = await ingestMetaAppContactSync(adminFalse(), CONTACT_APP, { organizationId: "org-1" });

    expect(r).toEqual({ status: "synced", contactId: "contact-1" });
    expect(state.rpcs).toHaveLength(1);
    expect(state.rpcs[0]?.name).toBe("fn_upsert_wa_contact");
    expect(state.rpcs[0]?.args).toMatchObject({
      p_org: "org-1",
      p_kind: "phone",
      p_chat_id: "5519999999999",
    });


    expect(state.rpcs[0]?.args.p_notify).toBeNull();
    expect(state.gravacoesDeContato).toEqual([
      {
        payload: { address_book_name: "Ana Souza" },
        filtros: [
          ["id", "contact-1"],
          ["organization_id", "org-1"],
          ["is_anonymized", false],
        ],
      },
    ]);
    expect(state.rpcs[0]?.args.p_phone).toContain("5519999999999");

    expect(state.marcacoes).toEqual([]);
    expect(state.pausas).toEqual([]);
    expect(state.auditorias).toEqual([]);
  });

  it("reuses the existing contact (same spelling of the number) instead of creating another one", async () => {
    state.contatoExistente = { id: "contact-9", phone_number: "+55 19 99999-9999" };

    const r = await ingestMetaAppContactSync(adminFalse(), CONTACT_APP, { organizationId: "org-1" });

    expect(r).toEqual({ status: "synced", contactId: "contact-1" });
    expect(state.rpcs[0]?.args.p_phone).toBe("+5519999999999");
  });

  it("`remove` (no name) does not write anything — deleting from the address does not delete from the CRM", async () => {
    const r = await ingestMetaAppContactSync(
      adminFalse(),
      { ...CONTACT_APP, name: null, action: "remove" },
      { organizationId: "org-1" },
    );

    expect(r).toEqual({ status: "ignored", reason: "sem_nome" });
    expect(state.rpcs).toEqual([]);
  });

  it("sync of ANOTHER number does not leak: session that does not own it does not write a line", async () => {
    state.sessao = null;

    const r = await ingestMetaAppContactSync(adminFalse(), CONTACT_APP, { organizationId: "org-1" });

    expect(r).toEqual({ status: "no_session" });
    expect(state.rpcs).toEqual([]);
    expect(state.marcacoes).toEqual([]);
    expect(state.pausas).toEqual([]);
  });

  it("internal warning number does not become contact", async () => {
    state.numeroInterno = true;

    const r = await ingestMetaAppContactSync(adminFalse(), CONTACT_APP, { organizationId: "org-1" });

    expect(r).toEqual({ status: "ignored", reason: "numero_interno_de_aviso" });
    expect(state.rpcs).toEqual([]);
  });

  it("upsert error becomes `failed` with reason, not `synced` misleading", async () => {
    state.erroContato = { code: "42501", message: "permission denied" };

    const r = await ingestMetaAppContactSync(adminFalse(), CONTACT_APP, { organizationId: "org-1" });

    expect(r).toEqual({ status: "failed", reason: "contato: permission denied" });
  });
});

describe("official webhook route delivers contact from app to ingestion", () => {
  it("well-signed payload: 200, and the outcome appears as `contato:*`", async () => {
    vi.resetModules();
    const secret = "app-secret-de-teste";
    vi.stubEnv("META_APP_SECRET", secret);
    const synchronized: unknown[] = [];

    vi.doMock("@/lib/channels/meta/session", () => ({
      metaSessionByWebhookToken: async () => ({ id: "sess-1", organizationId: "org-1", wabaId: "waba-1" }),
    }));
    vi.doMock("@/lib/channels/meta/app", () => ({
      appDaMeta: async () => ({ appSecret: secret, verifyToken: null }),
    }));
    vi.doMock("@/lib/supabase/admin", () => ({ createAdminClient: () => ({}) }));
    vi.doMock("@/lib/channels/meta/titular-apagado", () => ({
      perguntarTitularesApagadosNoLote: async () => ({ apagados: new Set<string>() }),
      MOTIVO_TITULAR_APAGADO: "titular_apagado_a_pedido",
      MOTIVO_CONTATO_ANONIMIZADO: "contato_anonimizado",
    }));
    vi.doMock("@/lib/channels/meta/ingest", () => ({
      ingestMetaInbound: async () => ({ status: "ingested" }),
      ingestMetaEcho: async () => ({ status: "ingested" }),
      ingestMetaAppContactSync: async (_a: unknown, e: unknown) => {
        synchronized.push(e);
        return { status: "synced", contactId: "contact-1" };
      },
    }));

    const { POST } = await import("@/app/api/v1/webhooks/meta/[token]/route");
    const raw = JSON.stringify(
      envelopeOfSync([
        {
          type: "contact",
          contact: { full_name: "Ana Souza", phone_number: "5519999999999" },
          action: "add",
          metadata: { timestamp: "1739321024" },
        },
      ]),
    );
    const response = await POST(
      {
        text: async () => raw,
        headers: new Headers({
          "x-hub-signature-256": `sha256=${createHmac("sha256", secret).update(raw, "utf8").digest("hex")}`,
        }),
      } as never,
      { params: Promise.resolve({ token: "t" }) } as never,
    );

    expect(response.status).toBe(200);
    expect(await response.json()).toEqual({ received: 1, outcomes: ["contato:synced"] });
    expect(synchronized).toHaveLength(1);
    vi.unstubAllEnvs();
  });
});

describe("contact from the app without a valid signature does not reach the ingestion", () => {
  const secret = "app-secret-de-teste";
  const raw = JSON.stringify(
    envelopeOfSync([
      { type: "contact", contact: { full_name: "Ana Souza", phone_number: "5519999999999" }, action: "add" },
    ]),
  );
  const cases: Array<[string, Record<string, string>]> = [
    ["sem header", {}],
    ["sha256 de zeros", { "x-hub-signature-256": `sha256=${"0".repeat(64)}` }],
    [
      "assinado com outro segredo",
      { "x-hub-signature-256": `sha256=${createHmac("sha256", "outro-segredo").update(raw, "utf8").digest("hex")}` },
    ],
  ];

  for (const [nameLocal, headers] of cases) {
    it(`${nameLocal}: 401 and no call to ingestMetaAppContactSync`, async () => {
      vi.resetModules();
      vi.stubEnv("META_APP_SECRET", secret);
      const synchronized: unknown[] = [];
      vi.doMock("@/lib/channels/meta/session", () => ({
        metaSessionByWebhookToken: async () => ({ id: "sess-1", organizationId: "org-1", wabaId: "waba-1" }),
      }));
      vi.doMock("@/lib/channels/meta/app", () => ({
        appDaMeta: async () => ({ appSecret: secret, verifyToken: null }),
      }));
      vi.doMock("@/lib/supabase/admin", () => ({ createAdminClient: () => ({}) }));
      vi.doMock("@/lib/channels/meta/titular-apagado", () => ({
        perguntarTitularesApagadosNoLote: async () => ({ apagados: new Set<string>() }),
        MOTIVO_TITULAR_APAGADO: "titular_apagado_a_pedido",
        MOTIVO_CONTATO_ANONIMIZADO: "contato_anonimizado",
      }));
      vi.doMock("@/lib/channels/meta/ingest", () => ({
        ingestMetaInbound: async () => ({ status: "ingested" }),
        ingestMetaEcho: async () => ({ status: "ingested" }),
        ingestMetaAppContactSync: async (_a: unknown, e: unknown) => {
          synchronized.push(e);
          return { status: "synced", contactId: "contact-1" };
        },
      }));

      const { POST } = await import("@/app/api/v1/webhooks/meta/[token]/route");
      const response = await POST(
        { text: async () => raw, headers: new Headers(headers) } as never,
        { params: Promise.resolve({ token: "t" }) } as never,
      );

      expect(response.status).toBe(401);
      expect(synchronized).toEqual([]);
      vi.unstubAllEnvs();
    });
  }
});

describe("partner channel: app contact from ANOTHER number does not leak", () => {
  const SECRET = "whsec_segredo_do_painel_123";
  const TS = "1700000000";
  const assinado = (body: string) =>
    new Headers({
      "x-datafy-signature-256": `sha256=${createHmac("sha256", SECRET).update(`${TS}.${body}`).digest("hex")}`,
      "x-datafy-timestamp": TS,
    });

  async function deliver(phoneNumberIdPayload: string) {
    vi.resetModules();
    vi.stubEnv("DATAFY_ENABLED", "true");
    const synchronized: unknown[] = [];
    vi.doMock("@/lib/channels/graph-parceiro/session", () => ({
      graphPartnerRefsDaSessao: async () => ({ phoneNumberId: "phone-1", wabaId: "waba-1" }),
    }));
    vi.doMock("@/lib/channels/meta/titular-apagado", () => ({
      perguntarTitularesApagadosNoLote: async () => ({ apagados: new Set<string>() }),
      MOTIVO_TITULAR_APAGADO: "titular_apagado_a_pedido",
      MOTIVO_CONTATO_ANONIMIZADO: "contato_anonimizado",
    }));
    vi.doMock("@/lib/channels/meta/ingest", () => ({
      ingestMetaInbound: async () => ({ status: "ingested" }),
      ingestMetaEcho: async () => ({ status: "ingested" }),
      ingestMetaAppContactSync: async (_a: unknown, e: unknown) => {
        synchronized.push(e);
        return { status: "synced", contactId: "contact-1" };
      },
    }));
    const { handleInboundWebhook } = await import("@/lib/channels/inbound");
    const { CHANNEL_PROVIDER_DATAFY } = await import("@/lib/channels/capabilities");
    const body = JSON.stringify(
      envelopeOfSync(
        [{ type: "contact", contact: { full_name: "Ana Souza", phone_number: "5519999999999" }, action: "add" }],
        phoneNumberIdPayload,
      ),
    );
    const r = await handleInboundWebhook({} as never, {
      session: { id: "sess-1", organization_id: "org-1", provider: CHANNEL_PROVIDER_DATAFY },
      rawBody: body,
      headers: assinado(body),
      secret: SECRET,
    });
    vi.unstubAllEnvs();
    return { r, sincronizados: synchronized };
  }

  it("payload from another `phone_number_id` from the same account: `outro_numero` and no ingestion", async () => {
    const { r, sincronizados: synchronized } = await deliver("phone-OUTRO");

    expect(r).toEqual({ ok: true, body: { received: 1, outcomes: ["outro_numero"] } });
    expect(synchronized).toEqual([]);
  });

  it("control: THIS session number is ingested", async () => {
    const { r, sincronizados: synchronized } = await deliver("phone-1");

    expect(r).toEqual({ ok: true, body: { received: 1, outcomes: ["contato:synced"] } });
    expect(synchronized).toHaveLength(1);
  });
});
