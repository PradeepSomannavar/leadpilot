import { beforeEach, describe, expect, it, vi } from "vitest";
import { normalizarMetadadosGoogle } from "@/lib/plataformas-de-anuncio/google/metadados-da-campanha";
import { criarClickRef } from "@/lib/plataformas-de-anuncio/google/captura-de-clique";
import { extrairEEstamparAtribuicaoGoogle } from "@/lib/plataformas-de-anuncio/google/atribuicao";
import { ensureConversationLead } from "@/lib/leads/nascimento-do-lead";
import { readAttribution } from "@/lib/conversoes/leitura-da-atribuicao";

vi.mock("@/lib/logger", () => ({ logger: { info: vi.fn(), warn: vi.fn(), error: vi.fn() } }));
vi.mock("@/lib/campanhas/origem-do-lead", () => ({
  conversationCampaignOrigin: vi.fn(async () => null),
  originMarker: vi.fn(),
}));
vi.mock("@/lib/leads/reabrir-perdido", () => ({ reopenRecentlyLostDeal: vi.fn(async () => null) }));
vi.mock("@/lib/leads/activity-emitter", () => ({
  emitLeadActivity: vi.fn(async () => ({ ok: true })),
}));

const ORG = "org-1";
type Row = Record<string, unknown>;
const CAMPAIGN = {
  utm_source: "google",
  utm_campaign: "Pesquisa Rio",
  utm_adset: "Grupo Barra",
  utm_ad: "Criativo A",
  utm_term: "consulta",
  utm_content: "texto",
  google_campaign_id: "90071992547409930001",
  google_adgroup_id: "456",
  google_ad_id: "789",
  google_customer_id: "1234567890",
};
let contacts: Row[];
let clicks: Row[];
let leads: Row[];
let nascimentos: Row[];

const admin = {
  from(table: string) {
    const filters: Array<(l: Row) => boolean> = [];
    let patch: Row | null = null;
    const q = {
      select: () => q,
      eq: (k: string, v: unknown) => (filters.push((l) => l[k] === v), q),
      is: (k: string, v: unknown) => (filters.push((l) => (l[k] ?? null) === v), q),
      order: () => q,
      limit: () => q,
      update: (v: Row) => ((patch = v), q),
      insert: async (v: Row) => {
        if (table !== "google_ads_click_refs") throw new Error(table);
        clicks.push({ ...structuredClone(v), matched_at: null, contact_id: null });
        return { error: null };
      },
      maybeSingle: async () => {
        const rows =
          table === "contacts"
            ? contacts
            : table === "google_ads_click_refs"
              ? clicks
              : table === "crm_leads"
                ? leads
                : table === "organizations"
                  ? [{ id: ORG, settings: {} }]
                  : table === "crm_pipelines"
                    ? [{ id: "funil", settings: {} }]
                    : table === "crm_stages"
                      ? [{ id: "etapa" }]
                      : [];


        const row = ["contacts", "google_ads_click_refs", "crm_leads"].includes(table)
          ? rows.find((l) => filters.every((f) => f(l)))
          : rows[0];
        if (row && patch) Object.assign(row, structuredClone(patch));
        return { data: row ? structuredClone(row) : null, error: null };
      },
    };
    return q;
  },
  async rpc(name: string, args: Row) {
    if (name === "fn_estampar_atribuicao_de_anuncio") {
      const c = contacts.find((l) => l.organization_id === args.p_org && l.id === args.p_contact);
      if (c && !(c.source_metadata as Row).ad_platform) {
        c.source = args.p_platform;
        c.source_metadata = { ...(c.source_metadata as Row), ...(args.p_metadata as Row) };
      }
      return { error: null };
    }
    if (name === "fn_nascer_lead_da_mensagem") {
      nascimentos.push(args);
      return { data: "lead-novo", error: null };
    }
    return { error: null, data: null };
  },
} as never;

beforeEach(() => {
  contacts = ["a", "b"].map((id) => ({
    id,
    organization_id: ORG,
    source: "whatsapp",
    source_metadata: { importado: true },
    is_blocked: false,
    is_personal: false,
    display_name: "Pessoa fictícia",
    tags: [],
  }));
  clicks = [];
  leads = [];
  nascimentos = [];
});

const be = (contactId = "a") =>
  ensureConversationLead(admin, {
    organizationId: ORG,
    contactId,
    conversationId: "conversa",
    messageId: "mensagem",
    nomeDoContato: null,
  });

describe("Google campaign metadata", () => {
  it("preserves labels and IDs separately, including IDs beyond the precision of number", () => {
    expect(
      normalizarMetadadosGoogle({
        " UTM_CAMPAIGN ": " Pesquisa Rio ",
        utm_adset: "Grupo Barra",
        utm_ad: "Criativo A",
        utm_term: "consulta",
        utm_content: "texto",
        utm_source: "google",
        campaignid: "90071992547409930001",
        adgroupid: "456",
        ad_id: "789",
        customerid: "1234567890",
      }),
    ).toEqual(CAMPAIGN);
  });

  it("a numeric UTM, click and connect does not invent IDs or account", () => {
    expect(
      normalizarMetadadosGoogle({
        utm_campaign: "123",
        utm_content: "456",
        gclid: "789",
        google_login_customer_id: "1234567890",
      }),
    ).toEqual({ utm_campaign: "123", utm_content: "456" });
  });

  it("accepts only permitted string fields; macros, URLs and malformed values ​​are discarded", () => {
    expect(
      normalizarMetadadosGoogle({
        utm_campaign: "{campaignid}",
        utm_adset: "<script>",
        utm_ad: "https://site.example/privado",
        utm_term: ["consulta"],
        utm_content: "linha\nquebrada",
        utm_medium: "x".repeat(201),
        campaignid: 123,
        adgroupid: "1e5",
        creative: "9".repeat(31),
        google_customer_id: "conta",
        email: "privado",
        phone: "privado",
        access_token: "segredo",
      }),
    ).toEqual({});
    expect(normalizarMetadadosGoogle(null)).toEqual({});
    expect(normalizarMetadadosGoogle([])).toEqual({});
  });

  it("Valid canonical ID wins over alias and labels do not go into ID fields", () => {
    expect(
      normalizarMetadadosGoogle({
        google_campaign_id: "00123",
        campaignid: "999",
        adgroupid: "Grupo Barra",
      }),
    ).toEqual({ google_campaign_id: "00123" });
    expect(normalizarMetadadosGoogle({
      utm_campaign: null, UTM_CAMPAIGN: "Antiga", google_ad_id: null, creative: "999",
    })).toEqual({});
  });

  it("account has ten digits and only accepts known formatting", () => {
    expect(normalizarMetadadosGoogle({ google_customer_id: "123-456-7890" })).toEqual({
      google_customer_id: "1234567890",
    });
    for (const value of ["123", "12345678901", "+1234567890", "123 456 7890"])
      expect(normalizarMetadadosGoogle({ google_customer_id: value })).toEqual({});
  });
});

describe("Google receipt → contact → native birth", () => {
  it("takes the projection of the URL to the contact and the card, without depending on the payload of a channel", async () => {
    const created = await criarClickRef(
      admin,
      ORG,
      { gclid: "clique-real" },
      {
        ...CAMPAIGN,
        email: "nao-persistir",
        ad_raw: "nao-persistir",
      },
    );
    expect(clicks[0]!.query_raw).toEqual({ ...CAMPAIGN, gclid: "clique-real" });
    const assignment = await extrairEEstamparAtribuicaoGoogle(
      admin,
      ORG,
      "a",
      `Olá [ref:${created!.token}]`,
    );
    expect(assignment).not.toBeNull();
    expect(contacts[0]!.source_metadata).toMatchObject({
      ...CAMPAIGN,
      ad_platform: "google_ads",
      ad_source_id: "clique-real",
      ad_id: null,
    });
    expect(
      await ensureConversationLead(admin, {
        organizationId: ORG,
        contactId: "a",
        conversationId: "conversa",
        messageId: "mensagem",
        nomeDoContato: null,
        atribuicaoDaMensagem: assignment!,
      }),
    ).toMatchObject({ criado: true });
    expect(nascimentos[0]!.p_source).toBe("google_ads");
    expect(nascimentos[0]!.p_source_metadata).toMatchObject(CAMPAIGN);
    expect(nascimentos[0]!.p_tags).toEqual(["Google_ads"]);
    expect(JSON.stringify(nascimentos)).not.toContain("nao-persistir");
  });

  it("ref from another organization and replay by another contact do not share the click", async () => {
    const created = await criarClickRef(admin, ORG, "clique", CAMPAIGN);
    const text = `[ref:${created!.token}]`;
    expect(await extrairEEstamparAtribuicaoGoogle(admin, "outra-org", "a", text)).toBeNull();
    expect(clicks[0]!.matched_at).toBeNull();
    expect(await extrairEEstamparAtribuicaoGoogle(admin, ORG, "a", text)).not.toBeNull();
    expect(await extrairEEstamparAtribuicaoGoogle(admin, ORG, "b", text)).toBeNull();
    expect(contacts[1]!.source_metadata).toEqual({ importado: true });
    expect(clicks[0]!.contact_id).toBe("a");
  });

  it("does not rewrite the first touch, even if the contact sends another ref", async () => {
    contacts[0]!.source = "site";
    contacts[0]!.source_metadata = { ad_platform: "site", utm_campaign: "Primeira" };
    const created = await criarClickRef(admin, ORG, "clique-novo", CAMPAIGN);
    await extrairEEstamparAtribuicaoGoogle(admin, ORG, "a", `[ref:${created!.token}]`);
    expect(contacts[0]!.source_metadata).toEqual({ ad_platform: "site", utm_campaign: "Primeira" });
    await be();
    expect(nascimentos[0]!.p_source).toBe("site");
    expect(nascimentos[0]!.p_source_metadata).toEqual({
      ad_platform: "site",
      utm_campaign: "Primeira",
    });
  });

  it("new business uses the new click and the contact keeps the original campaign", async () => {
    contacts[0]!.source = "google_ads";
    contacts[0]!.source_metadata = {
      ad_platform: "google_ads",
      utm_campaign: "Primeira",
      ad_source_id: "antigo",
    };
    const created = await criarClickRef(admin, ORG, "clique-novo", CAMPAIGN);
    const assignment = await extrairEEstamparAtribuicaoGoogle(
      admin,
      ORG,
      "a",
      `[ref:${created!.token}]`,
    );
    await ensureConversationLead(admin, {
      organizationId: ORG,
      contactId: "a",
      conversationId: "conversa",
      messageId: "mensagem",
      nomeDoContato: null,
      atribuicaoDaMensagem: assignment!,
    });
    expect(contacts[0]!.source_metadata).toMatchObject({
      utm_campaign: "Primeira",
      ad_source_id: "antigo",
    });
    expect(nascimentos[0]!.p_source_metadata).toMatchObject({
      ...CAMPAIGN,
      ad_source_id: "clique-novo",
    });
  });

  it("old receipt is redesigned and without a campaign it continues to attribute only the click", async () => {
    clicks.push({
      organization_id: ORG,
      token: "K7M2P9",
      matched_at: null,
      gclid: "clique-antigo",
      query_raw: {
        utm_campaign: "Real",
        campaignid: "123",
        access_token: "nao-atravessa",
        utm_ad: {},
      },
    });
    await extrairEEstamparAtribuicaoGoogle(admin, ORG, "a", "[ref:K7M2P9]");
    expect(contacts[0]!.source_metadata).toMatchObject({
      utm_campaign: "Real",
      google_campaign_id: "123",
    });
    expect(JSON.stringify(contacts[0]!.source_metadata)).not.toContain("nao-atravessa");
    const created = await criarClickRef(admin, ORG, "so-clique", {});
    await extrairEEstamparAtribuicaoGoogle(admin, ORG, "b", `[ref:${created!.token}]`);
    expect(contacts[1]!.source_metadata).toMatchObject({
      ad_platform: "google_ads",
      ad_source_id: "so-clique",
    });
    expect(contacts[1]!.source_metadata).toHaveProperty("google_customer_id", null);
  });

  it("first partial Google cleans old fields and does not send the conversion as Meta", async () => {
    contacts[0]!.source_metadata = {
      importado: true,
      campo_do_integrador: "preservar",
      utm_source: "facebook",
      utm_campaign: "Campanha antiga",
      utm_adset: "Grupo antigo",
      utm_ad: "Anúncio antigo",
      utm_content: "Texto antigo",
      google_campaign_id: "999",
      google_customer_id: "9999999999",
      ad_click_source: "site",
      fbc: "fb.1.antigo",
      fbp: "fb.1.antigo",
    };
    const created = await criarClickRef(admin, ORG, "clique-atual", {
      utm_term: "consulta atual",
      google_adgroup_id: "456",
    });
    const assignment = await extrairEEstamparAtribuicaoGoogle(
      admin,
      ORG,
      "a",
      `[ref:${created!.token}]`,
    );
    expect(contacts[0]!.source_metadata).toMatchObject({
      importado: true,
      campo_do_integrador: "preservar",
      utm_source: null,
      utm_campaign: null,
      utm_adset: null,
      utm_ad: null,
      utm_content: null,
      google_campaign_id: null,
      google_customer_id: null,
      utm_term: "consulta atual",
      google_adgroup_id: "456",
      ad_click_source: null,
      fbc: null,
      fbp: null,
    });
    expect(await readAttribution(admin, ORG, "a")).toEqual({
      temAtribuicao: true,
      atribuicao: {
        plataforma: "google_ads",
        cliqueDeOrigem: "clique-atual",
        identificadoresGoogle: { gclid: "clique-atual" },
        telefone: null,
      },
    });
    await ensureConversationLead(admin, {
      organizationId: ORG,
      contactId: "a",
      conversationId: "conversa",
      messageId: "mensagem",
      nomeDoContato: null,
      atribuicaoDaMensagem: assignment!,
    });
    expect(nascimentos[0]!.p_source_metadata).toMatchObject({
      utm_campaign: null,
      google_campaign_id: null,
      google_customer_id: null,
      google_adgroup_id: "456",
      utm_term: "consulta atual",
    });
  });

  it("imported contact gains origin; business already open maintains historical portrait", async () => {
    leads.push({
      id: "lead-anterior",
      organization_id: ORG,
      contact_id: "a",
      status: "open",
      source_metadata: {},
    });
    const created = await criarClickRef(admin, ORG, "clique", CAMPAIGN);
    await extrairEEstamparAtribuicaoGoogle(admin, ORG, "a", `[ref:${created!.token}]`);
    expect(await be()).toMatchObject({ criado: false, motivo: "ja_existe" });
    expect(contacts[0]!.source_metadata).toMatchObject(CAMPAIGN);
    expect(nascimentos).toEqual([]);
    expect(leads[0]!.source_metadata).toEqual({});
  });
});
