import { createHmac } from "node:crypto";

import { beforeEach, describe, expect, it, vi } from "vitest";

import { bancoFalso, operacao, type BancoFalso, type Cadeia } from "@/tests/helpers/banco-falso-da-cobranca";
import {
  ESPERADO_DO_EXEMPLO,
  entregaDoLeadAds,
} from "@/lib/leads/lead-ads/payload-de-exemplo";

const ORG = "11111111-1111-4111-8111-111111111111";
const PAGE_ORG = "22222222-2222-4222-8222-222222222222";
const APP_SECRET = "segredo-do-app-da-meta-de-teste";
const PATH_TOKEN = "token-do-caminho";

const h = vi.hoisted(() => ({
  criarLead: vi.fn(),
  registrar: vi.fn(),
  decifrar: vi.fn(),
  app: vi.fn(),
  busca: vi.fn(),
  audit: vi.fn(),
  limite: vi.fn(),
  banco: undefined as unknown,
}));

vi.mock("@/lib/audit", () => ({ audit: h.audit }));
vi.mock("@/lib/ai/dispatcher/rate-limit", () => ({ checkRateLimit: h.limite }));

vi.mock("@/lib/supabase/admin", () => ({
  createAdminClient: () => h.banco,
}));
vi.mock("@/lib/webhooks/secrets", () => ({
  decryptWebhookSecret: h.decifrar,
  encryptWebhookSecret: vi.fn(),
}));
vi.mock("@/lib/webhooks/captacao", () => ({
  registrarCaptacao: h.registrar,
  registrarCaptacaoRecusada: h.registrar,
}));
vi.mock("@/app/api/v1/leads/_handler", () => ({
  createLeadHandler: h.criarLead,
}));
// Meta's App has its own suite; here it is the secret's FLOOR, and what this
// file measures is what the route does with it (including when it does not exist).
vi.mock("@/lib/channels/meta/app", () => ({
  appDaMeta: h.app,
}));
vi.mock("@/lib/leads/lead-ads/respostas-na-meta", async (importOriginal) => {
  const original = (await importOriginal()) as Record<string, unknown>;
  return { ...original, buscarRespostasDoLead: h.busca };
});

/** The ADDRESS's source: it claims no page; fetching starts off. */
const URL_SOURCE = {
  id: "fonte-meta-1",
  name: "Formulário de captação",
  organization_id: ORG,
  default_pipeline_id: "pipe-1",
  default_stage_id: "stage-configurada",
  is_active: true,
  meta_page_id: null as string | null,
  meta_lead_retrieval: false,
  meta_page_token_encrypted: null as string | null,
};

/** The source that CLAIMS the notification's page — from another organization, on purpose. */
const PAGE_SOURCE = {
  id: "fonte-meta-2",
  name: "Formulário da página B",
  organization_id: PAGE_ORG,
  default_pipeline_id: "pipe-2",
  default_stage_id: "stage-b",
  is_active: true,
  meta_page_id: ESPERADO_DO_EXEMPLO.pageId as string | null,
  meta_lead_retrieval: true,
  meta_page_token_encrypted: "\\x00ff11" as string | null,
};

interface State {
  /** The source resolved by the path's `path_token`. */
  fonteDaUrl: typeof URL_SOURCE;
  /** The sources that claim pages (result of the `in` filter). */
  donas: Array<typeof URL_SOURCE>;
  /** Cards that already exist in the pipeline, by normalized phone. */
  cards: Array<{
    id: string;
    organization_id: string;
    contact_id: string;
    stage_id: string;
    phone_number: string;
    external_id: string;
  }>;
  /** Contacts that already exist, by normalized phone. */
  contatos: Array<{ id: string; organization_id: string; phone_number: string }>;
}

function newState(): State {
  return { fonteDaUrl: { ...URL_SOURCE }, donas: [], cards: [], contatos: [] };
}

let state: State = newState();

function responder(chain: Cadeia) {
  if (chain.tabela === "webhook_sources") {
    if (operacao(chain) === "update") return {};
    const pages = chain.passos.find((p) => p.metodo === "in" && p.args[0] === "meta_page_id")?.args[1];
    if (Array.isArray(pages)) {
      return { data: state.donas.filter((f) => f.meta_page_id && pages.includes(f.meta_page_id)) };
    }
    const tokenDoPath = chain.passos.find((p) => p.metodo === "eq" && p.args[0] === "path_token")?.args[1];
    if (typeof tokenDoPath === "string") {
      return { data: tokenDoPath === PATH_TOKEN ? state.fonteDaUrl : null };
    }
    return { data: state.fonteDaUrl };
  }
  if (chain.tabela === "crm_leads") {
    const byLeadgen = chain.passos.find((p) => p.args[0] === "external_id")?.args[1];
    if (typeof byLeadgen === "string") {
      const found = state.cards.find((c) => c.external_id === byLeadgen);
      return { data: found ?? null };
    }
    const phone = chain.passos.find((p) => p.args[0] === "phone_number")?.args[1];
    const match = state.cards.find((c) => c.phone_number === phone);
    return { data: match ?? null };
  }
  if (chain.tabela === "contacts") {
    const phone = chain.passos.find((p) => p.args[0] === "phone_number")?.args[1];
    const match = state.contatos.find((c) => c.phone_number === phone);
    return { data: match ?? null };
  }
  return {};
}

function fakeDb(): BancoFalso {
  const fake = bancoFalso(responder);
  h.banco = fake.cliente;
  return fake;
}

function signedBody(body: string, secret = APP_SECRET): string {
  return `sha256=${createHmac("sha256", secret).update(body, "utf8").digest("hex")}`;
}

function makeRequest(body: string, options: { assinatura?: string | null; url?: string } = {}) {
  const signature = options.assinatura === undefined ? signedBody(body) : options.assinatura;
  const headers = new Headers({ "content-type": "application/json" });
  if (signature !== null) headers.set("x-hub-signature-256", signature);
  return {
    url: options.url ?? `http://localhost:3000/api/v1/webhooks/meta-lead-ads/${PATH_TOKEN}`,
    nextUrl: new URL(options.url ?? `http://localhost:3000/api/v1/webhooks/meta-lead-ads/${PATH_TOKEN}`),
    headers,
    text: async () => body,
  };
}

async function loadRoute() {
  return import("./route");
}

async function deliver(
  body: string,
  options: { assinatura?: string | null; token?: string } = {},
): Promise<Response> {
  const route = await loadRoute();
  const req = makeRequest(body, { assinatura: options.assinatura });
  const response = await route.POST(req as never, { params: Promise.resolve({ token: options.token ?? PATH_TOKEN }) });
  return response as unknown as Response;
}

beforeEach(() => {
  state = newState();
  h.criarLead.mockReset();
  h.registrar.mockReset();
  h.decifrar.mockReset();
  h.app.mockReset();
  h.busca.mockReset();
  h.audit.mockReset();
  h.limite.mockReset();
  h.limite.mockResolvedValue({ allowed: true });

  h.app.mockResolvedValue({ appSecret: APP_SECRET, verifyToken: "verify-token-do-app" });
  h.decifrar.mockResolvedValue("token-de-pagina-em-claro");
  h.busca.mockResolvedValue({
    ok: true,
    respostas: [
      { campo: "full_name", valor: "Maria Aparecida Souza" },
      { campo: "phone_number", valor: "+55 11 98888-7777" },
      { campo: "email", valor: "maria@exemplo.com.br" },
      { campo: "qual_o_seu_objetivo", valor: "Comprar nos próximos 30 dias" },
    ],
  });
  h.registrar.mockResolvedValue(undefined);
  // The canonical writer returns the card's ROW (`{ id, …fields }`), and not an
  // envelope: it is the contract of `createLeadHandler(admin, { org, actor }, fields)`.
  h.criarLead.mockImplementation(async (_admin: unknown, _ctx: unknown, fields: Record<string, unknown>) => ({
    id: "card-novo",
    ...fields,
  }));
});

describe("GET — URL verification", () => {
  it("returns the challenge as PLAIN TEXT when verify_token matches", async () => {
    fakeDb();
    const route = await loadRoute();
    const req = makeRequest("", {
      url:
        "http://localhost:3000/api/v1/webhooks/meta-lead-ads/qualquer-token" +
        "?hub.mode=subscribe&hub.verify_token=verify-token-do-app&hub.challenge=desafio-123",
    });

    const response = (await route.GET(req as never, { params: Promise.resolve({ token: "qualquer-token" }) })) as Response;

    expect(response.status).toBe(200);
    // Plain text, without the `{data:…}` envelope: the platform compares the body with the
    // challenge it sent, and a JSON would fail the new URL at registration.
    expect(response.headers.get("content-type")).toContain("text/plain");
    expect(await response.text()).toBe("desafio-123");
  });

  it("403 when the verify_token does NOT match — and it does not return the challenge", async () => {
    fakeDb();
    const route = await loadRoute();
    const req = makeRequest("", {
      url:
        "http://localhost:3000/api/v1/webhooks/meta-lead-ads/qualquer-token" +
        "?hub.mode=subscribe&hub.verify_token=outro&hub.challenge=desafio-123",
    });

    const response = (await route.GET(req as never, { params: Promise.resolve({ token: "qualquer-token" }) })) as Response;

    expect(response.status).toBe(403);
  });

  it("403 without the challenge — and without a verify token configured in the installation", async () => {
    fakeDb();
    h.app.mockResolvedValue({ appSecret: null, verifyToken: null });
    const route = await loadRoute();
    const req = makeRequest("", {
      url: "http://localhost:3000/api/v1/webhooks/meta-lead-ads/x?hub.mode=subscribe&hub.verify_token=&hub.challenge=desafio",
    });
    const response = (await route.GET(req as never, { params: Promise.resolve({ token: "x" }) })) as Response;
    expect(response.status).toBe(403);
  });
});

describe("POST — assinatura", () => {
  it("valid payload: the APP signature matches, the lead is ingested and the response is `recebido`", async () => {
    const fake = fakeDb();
    const body = entregaDoLeadAds();

    const response = await deliver(body);
    expect(response.ok).toBe(true);
    const json = (await response.json()) as { data: { recebido: boolean; leads: Array<{ desfecho: string; lead_id: string }>; ignorados: unknown[] } };
    expect(json.data.recebido).toBe(true);
    expect(json.data.leads).toHaveLength(1);
    expect(json.data.leads[0]!.desfecho).toBe("criado");
    expect(json.data.leads[0]!.lead_id).toBe("card-novo");
    // A good delivery has nothing to ignore — the empty list is the "nothing to hide".
    expect(json.data.ignorados).toEqual([]);

    expect(h.criarLead).toHaveBeenCalledTimes(1);
    const [, ctx, fields] = h.criarLead.mock.calls[0]! as [
      unknown,
      { organization_id: string },
      Record<string, unknown>,
    ];
    expect(ctx.organization_id).toBe(ORG);
    expect(fields).toMatchObject({
      stage_id: "stage-configurada",
      external_id: ESPERADO_DO_EXEMPLO.leadgenId,
      source: "meta_ads",
    });

    // The IDENTITY lives in the record (`contacts`), and not on the card: it is the contact's
    // INSERT that carries name, phone and email.
    const contactInsert = fake.cadeias.find((c) => c.tabela === "contacts" && operacao(c) === "insert");
    expect(contactInsert).toBeDefined();
    const contactRow = contactInsert!.passos.find((p) => p.metodo === "insert")!.args[0] as Record<string, unknown>;
    expect(contactRow).toMatchObject({
      organization_id: ORG,
      name: ESPERADO_DO_EXEMPLO.nome,
      email: ESPERADO_DO_EXEMPLO.email,
      source: "meta_ads",
    });
    expect(String(contactRow.phone_number)).toMatch(/^\+55/);
    // The source was read ONCE, by the path token.
    const reads = fake.cadeias.filter((c) => c.tabela === "webhook_sources" && operacao(c) === "select");
    expect(reads.length).toBe(2); // the path read + the notice's page read
  });

  it("missing signature → 401 and NOTHING is read from the database after the body", async () => {
    const fake = fakeDb();
    const response = await deliver(entregaDoLeadAds(), { assinatura: null });

    expect(response.status).toBe(401);
    const envelope = (await response.json()) as { error: { code: string; message: string } };
    expect(envelope.error.code).toBe("unauthorized");
    expect(envelope.error.message).toBe("assinatura_ausente");
    expect(h.criarLead).not.toHaveBeenCalled();
    // The path's source is read first (it is the 404); no write happens.
    expect(fake.cadeias.filter((c) => operacao(c) !== "select")).toEqual([]);
  });

  it("signature with ANOTHER secret → 401 assinatura_invalida", async () => {
    fakeDb();
    const body = entregaDoLeadAds();
    const response = await deliver(body, { assinatura: signedBody(body, "segredo-do-atacante") });

    expect(response.status).toBe(401);
    const envelope = (await response.json()) as { error: { code: string; message: string } };
    expect(envelope.error.code).toBe("unauthorized");
    expect(envelope.error.message).toBe("assinatura_invalida");
    expect(h.criarLead).not.toHaveBeenCalled();
  });

  it("body altered after signing → 401 (the HMAC covers the RAW body)", async () => {
    fakeDb();
    const body = entregaDoLeadAds();
    const response = await deliver(body.replace(ESPERADO_DO_EXEMPLO.nome, "Outra Pessoa"), {
      assinatura: signedBody(body),
    });
    expect(response.status).toBe(401);
    expect(h.criarLead).not.toHaveBeenCalled();
  });

  it("installation WITHOUT the App secret → 401 closed, and not a generous 200", async () => {
    fakeDb();
    h.app.mockResolvedValue({ appSecret: null, verifyToken: null });
    const body = entregaDoLeadAds();
    // The signature is made with the secret the installation does NOT have: none passes.
    const response = await deliver(body, { assinatura: signedBody(body, "qualquer") });

    expect(response.status).toBe(401);
    const envelope = (await response.json()) as { error: { code: string; message: string } };
    expect(envelope.error.code).toBe("unauthorized");
    // Distinct from `assinatura_ausente`: here there is no secret to check, and it is the
    // installation that is missing configuration — the reason says which of the two it is.
    expect(envelope.error.message).toBe("segredo_ausente");
    expect(h.criarLead).not.toHaveBeenCalled();
  });

  it("unknown path token → 404, and nothing else is read", async () => {
    const fake = fakeDb();
    const response = await deliver(entregaDoLeadAds(), { token: "nao-existe" });

    expect(response.status).toBe(404);
    expect(h.criarLead).not.toHaveBeenCalled();
    expect(fake.cadeias.filter((c) => operacao(c) !== "select")).toEqual([]);
  });
});

describe("POST — the answers that did not come in the notification", () => {
  it("fetching OFF (the default): a notification with no answers is IGNORED with a named reason", async () => {
    const fake = fakeDb();
    const body = entregaDoLeadAds({ comRespostas: false });

    const response = await deliver(body);
    expect(response.ok).toBe(true);
    const json = (await response.json()) as { data: { leads: unknown[]; ignorados: Array<{ leadgen_id: string; motivo: string }> } };
    expect(json.data.leads).toEqual([]);
    expect(json.data.ignorados).toEqual([
      { leadgen_id: ESPERADO_DO_EXEMPLO.leadgenId, motivo: "sem_field_data" },
    ]);
    expect(h.busca).not.toHaveBeenCalled();
    expect(h.criarLead).not.toHaveBeenCalled();
    expect(fake.cadeias.filter((c) => operacao(c) !== "select")).toEqual([]);
  });

  it("fetching ON and the platform answers: the lead comes in with the answers from the fetch", async () => {
    const fake = fakeDb();
    state.fonteDaUrl.meta_lead_retrieval = true;
    state.fonteDaUrl.meta_page_token_encrypted = "\\x00ff22";

    const response = await deliver(entregaDoLeadAds({ comRespostas: false }));
    expect(response.ok).toBe(true);

    // The fetch was ONE, by the lead id, with the DECRYPTED token — never the encrypted one.
    expect(h.busca).toHaveBeenCalledTimes(1);
    expect(h.busca.mock.calls[0]![0]).toEqual({
      leadgenId: ESPERADO_DO_EXEMPLO.leadgenId,
      token: "token-de-pagina-em-claro",
    });
    expect(h.decifrar).toHaveBeenCalledWith(expect.anything(), "\\x00ff22");

    expect(h.criarLead).toHaveBeenCalledTimes(1);
    const [, , fields] = h.criarLead.mock.calls[0]! as [unknown, unknown, Record<string, unknown>];
    expect(fields).toMatchObject({ external_id: ESPERADO_DO_EXEMPLO.leadgenId });

    // What the fetch returned is what the record receives: without that, the lead would come in
    // blank, which is the defect slice 1-bis came to fix.
    const contactInsert = fake.cadeias.find((c) => c.tabela === "contacts" && operacao(c) === "insert");
    const contactRow = contactInsert!.passos.find((p) => p.metodo === "insert")!.args[0] as Record<string, unknown>;
    expect(contactRow).toMatchObject({
      organization_id: ORG,
      name: "Maria Aparecida Souza",
      email: "maria@exemplo.com.br",
    });
    expect(String(contactRow.phone_number)).toBe("+5511988887777");
  });

  it("fetching ON and the platform does NOT answer: ignored `sem_respostas_na_meta`, with no invented data", async () => {
    const fake = fakeDb();
    state.fonteDaUrl.meta_lead_retrieval = true;
    state.fonteDaUrl.meta_page_token_encrypted = "\\x00ff22";
    h.busca.mockResolvedValue({ ok: false, motivo: "recusada_pela_meta", detalhe: "http_401" });

    const response = await deliver(entregaDoLeadAds({ comRespostas: false }));
    expect(response.ok).toBe(true);
    const json = (await response.json()) as { data: { leads: unknown[]; ignorados: Array<{ motivo: string; detalhe?: string }> } };
    expect(json.data.leads).toEqual([]);
    expect(json.data.ignorados).toEqual([
      {
        leadgen_id: ESPERADO_DO_EXEMPLO.leadgenId,
        motivo: "sem_respostas_na_meta",
        detalhe: "recusada_pela_meta:http_401",
      },
    ]);
    // The design point: NO blank card. A lead without a name does not come in.
    expect(h.criarLead).not.toHaveBeenCalled();
    expect(fake.cadeias.filter((c) => operacao(c) !== "select")).toEqual([]);
  });

  it("fetching ON with no page token pasted: ignored, and the platform is not called", async () => {
    fakeDb();
    state.fonteDaUrl.meta_lead_retrieval = true;
    state.fonteDaUrl.meta_page_token_encrypted = null;

    const response = await deliver(entregaDoLeadAds({ comRespostas: false }));
    const json = (await response.json()) as { data: { ignorados: Array<{ motivo: string; detalhe?: string }> } };
    expect(json.data.ignorados[0]!.motivo).toBe("sem_respostas_na_meta");
    expect(json.data.ignorados[0]!.detalhe).toBe("sem_token_da_pagina");
    expect(h.busca).not.toHaveBeenCalled();
    expect(h.criarLead).not.toHaveBeenCalled();
  });

  it("a stored token that does NOT decrypt: named refusal, without calling the platform", async () => {
    fakeDb();
    state.fonteDaUrl.meta_lead_retrieval = true;
    state.fonteDaUrl.meta_page_token_encrypted = "\\xdead";
    h.decifrar.mockResolvedValue(null);

    const response = await deliver(entregaDoLeadAds({ comRespostas: false }));
    const json = (await response.json()) as { data: { ignorados: Array<{ detalhe?: string }> } };
    expect(json.data.ignorados[0]!.detalhe).toBe("token_indecifravel");
    expect(h.busca).not.toHaveBeenCalled();
    expect(h.criarLead).not.toHaveBeenCalled();
  });
});

describe("POST — whose the lead is: the PAGE, and not the path token", () => {
  it("the source that claims the page is the owner, even from ANOTHER organization", async () => {
    fakeDb();
    state.donas = [{ ...PAGE_SOURCE, meta_page_id: ESPERADO_DO_EXEMPLO.pageId }];

    const response = await deliver(entregaDoLeadAds());
    expect(response.ok).toBe(true);

    // The URL belongs to org A's source; the lead belongs to org B's page. Without the routing
    // by page, this card would land in org A's pipeline.
    expect(h.criarLead).toHaveBeenCalledTimes(1);
    const [, ctx, fields] = h.criarLead.mock.calls[0]! as [
      unknown,
      { organization_id: string; actor: { type: string; id: string } },
      Record<string, unknown>,
    ];
    expect(ctx.organization_id).toBe(PAGE_ORG);
    expect(fields.stage_id).toBe("stage-b");
    expect(fields.pipeline_id).toBe("pipe-2");
    // The actor is the source that owns the page, and not the address's: it is what the audit
    // and the card timeline show.
    expect(ctx.actor).toEqual({ type: "webhook_source", id: "fonte-meta-2" });
  });

  it("a page with no owner does NOT inherit the URL source when it claims another page", async () => {
    fakeDb();
    state.fonteDaUrl.meta_page_id = "999888777";

    const response = await deliver(entregaDoLeadAds());
    expect(response.ok).toBe(true);
    const json = (await response.json()) as { data: { leads: unknown[]; ignorados: Array<{ motivo: string }> } };
    expect(json.data.leads).toEqual([]);
    expect(json.data.ignorados).toEqual([
      { leadgen_id: ESPERADO_DO_EXEMPLO.leadgenId, motivo: "pagina_sem_dono" },
    ]);
    expect(h.criarLead).not.toHaveBeenCalled();
  });

  it("page with the owner OFF: ignored `pagina_desligada`, nothing is written", async () => {
    fakeDb();
    state.donas = [{ ...PAGE_SOURCE, is_active: false }];

    const response = await deliver(entregaDoLeadAds());
    const json = (await response.json()) as { data: { ignorados: Array<{ motivo: string }> } };
    expect(json.data.ignorados).toEqual([
      { leadgen_id: ESPERADO_DO_EXEMPLO.leadgenId, motivo: "pagina_desligada" },
    ]);
    expect(h.criarLead).not.toHaveBeenCalled();
  });

  it("the fetch uses the OWNING page's token, and decrypts it ONCE per delivery", async () => {
    fakeDb();
    state.donas = [{ ...PAGE_SOURCE }];
    state.fonteDaUrl.meta_lead_retrieval = true;
    // The URL's source has its own token; the lead belongs to the page, so the token that counts
    // is the page's — using the URL's would fetch from the wrong page.
    state.fonteDaUrl.meta_page_token_encrypted = "\\xcafe";

    // Two entries of the SAME page in the same delivery: decryption is an RPC, and it must not
    // be paid twice.
    const body = JSON.stringify({
      object: "page",
      entry: [
        {
          id: ESPERADO_DO_EXEMPLO.pageId,
          time: Math.floor(Date.now() / 1000),
          changes: [
            { field: "leadgen", value: { leadgen_id: "111", page_id: ESPERADO_DO_EXEMPLO.pageId, form_id: "1" } },
            { field: "leadgen", value: { leadgen_id: "222", page_id: ESPERADO_DO_EXEMPLO.pageId, form_id: "1" } },
          ],
        },
      ],
    });

    const response = await deliver(body);
    expect(response.ok).toBe(true);
    expect(h.busca).toHaveBeenCalledTimes(2);
    expect(h.decifrar).toHaveBeenCalledTimes(1);
    expect(h.decifrar).toHaveBeenCalledWith(expect.anything(), "\\x00ff11");
  });
});

describe("POST — delayed delivery", () => {
  it("a notification from two hours ago COMES IN, with the age marked on the capture trace", async () => {
    fakeDb();
    const now = Math.floor(Date.now() / 1000);
    const body = entregaDoLeadAds({ entradaEm: now - 7_200, comRespostas: false });
    state.fonteDaUrl.meta_lead_retrieval = true;
    state.fonteDaUrl.meta_page_token_encrypted = "\\x00ff22";

    const response = await deliver(body);
    expect(response.ok).toBe(true);
    const json = (await response.json()) as { data: { leads: Array<{ desfecho: string }> } };
    // The point: it is NOT 401. The platform redelivers for hours, and refusing here
    // lost the lead for good.
    expect(json.data.leads).toHaveLength(1);
    expect(json.data.leads[0]!.desfecho).toBe("criado");

    // The age goes in the `utm` of the capture row: it is recorded, with no new column.
    const [, capture] = h.registrar.mock.calls[0]! as [unknown, { utm?: Record<string, string> }];
    const age = Number(capture.utm?.recebido_com_atraso_segundos);
    expect(Number.isFinite(age)).toBe(true);
    expect(age).toBeGreaterThanOrEqual(7_000);
  });

  it("an on-time delivery does not carry the delay stamp", async () => {
    fakeDb();
    const body = entregaDoLeadAds({ entradaEm: Math.floor(Date.now() / 1000) });
    await deliver(body);
    const [, capture] = h.registrar.mock.calls[0]! as [unknown, { utm?: Record<string, string> }];
    // `undefined` and not `0`: "I don't know the age" is different from "it arrived on time".
    expect(capture.utm).toBeUndefined();
  });
});

describe("POST — the same notice twice", () => {
  it("a redelivery of the same leadgen_id replies `duplicado`, with no second card or second contact", async () => {
    const fake = fakeDb();
    // The card already exists: the unique index and the lookup by `external_id` return the same one.
    state.cards = [
      {
        id: "card-existente",
        organization_id: ORG,
        contact_id: "contato-existente",
        stage_id: "stage-configurada",
        phone_number: ESPERADO_DO_EXEMPLO.telefone,
        external_id: ESPERADO_DO_EXEMPLO.leadgenId,
      },
    ];
    state.contatos = [
      { id: "contato-existente", organization_id: ORG, phone_number: ESPERADO_DO_EXEMPLO.telefone },
    ];

    const body = entregaDoLeadAds();
    const first = await deliver(body);
    const second = await deliver(body);

    expect(first.ok).toBe(true);
    expect(second.ok).toBe(true);
    const json = (await second.json()) as { data: { leads: Array<{ desfecho: string; lead_id: string }> } };
    // The second delivery is NOT an error for the platform (200) and says what happened.
    expect(json.data.leads[0]!.desfecho).toBe("duplicado");
    expect(json.data.leads[0]!.lead_id).toBe("card-existente");
    expect(fake.cadeias.filter((c) => c.tabela === "crm_leads" && operacao(c) === "insert")).toEqual([]);
  });
});

describe("POST — what whoever operates sees, and the public door's ceiling", () => {
  it("an ignored lead with an owning source appears in received leads with its reason and no answers", async () => {
    fakeDb();
    await deliver(entregaDoLeadAds({ comRespostas: false }));
    expect(h.registrar).toHaveBeenCalledTimes(1);
    const [, capture] = h.registrar.mock.calls[0]! as [unknown, Record<string, unknown>];
    expect(capture).toMatchObject({
      organizationId: ORG,
      webhookSourceId: URL_SOURCE.id,
      outcome: "recusado",
      rejectReason: "lead_ads_sem_respostas",
      fields: { leadgen_id: ESPERADO_DO_EXEMPLO.leadgenId },
    });
  });

  it("the fetch that failed appears under the owning page's organization", async () => {
    fakeDb();
    state.donas = [{ ...PAGE_SOURCE }];
    h.busca.mockResolvedValue({ ok: false, motivo: "recusada_pela_meta", detalhe: "http_401" });
    await deliver(entregaDoLeadAds({ comRespostas: false }));
    const [, capture] = h.registrar.mock.calls[0]! as [unknown, Record<string, unknown>];
    expect(capture).toMatchObject({
      organizationId: PAGE_ORG,
      rejectReason: "lead_ads_busca_falhou",
      fields: { detalhe: "recusada_pela_meta:http_401" },
    });
  });

  it("a page with no owner does NOT enter any organization's Leads received", async () => {
    fakeDb();
    state.fonteDaUrl.meta_page_id = "999888777";
    await deliver(entregaDoLeadAds());
    expect(h.registrar).not.toHaveBeenCalled();
  });

  it("a refused signature stays in the audit trail of the address's organization", async () => {
    fakeDb();
    const response = await deliver(entregaDoLeadAds(), { assinatura: "sha256=00" });
    expect(response.status).toBe(401);
    expect(h.audit).toHaveBeenCalledWith(
      expect.objectContaining({
        action: "webhook.inbound_invalid_signature",
        organizationId: ORG,
        resourceId: URL_SOURCE.id,
      }),
    );
  });

  it("above the ceiling it replies 429 before reading the database", async () => {
    const fake = fakeDb();
    h.limite.mockResolvedValue({ allowed: false });
    const response = await deliver(entregaDoLeadAds());
    expect(response.status).toBe(429);
    expect(fake.cadeias).toEqual([]);
  });
});
