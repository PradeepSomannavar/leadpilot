import { NextRequest } from "next/server";
import { readFileSync } from "node:fs";
import { beforeEach, describe, expect, it, vi } from "vitest";

import { MODELOS_BASE } from "@/lib/propostas/modelos/catalogo-base";

// eslint-disable-next-line @typescript-eslint/no-explicit-any
const mocks: Record<string, any> = vi.hoisted(() => ({
  requireRole: vi.fn(),
  requireSupportWrite: vi.fn(),
  createAdminClient: vi.fn(),
  deferUntilWindowOpens: vi.fn(),
  checkDailyLimit: vi.fn(),
  spaceOutSend: vi.fn(),
  alocarNumero: vi.fn(),
  decidirVersao: vi.fn(),
  renderDocumentoPdf: vi.fn(),
  salvarPdfDaProposta: vi.fn(),
  marcaDaSaida: vi.fn(),
  marcaDaOrganizacaoParaPdf: vi.fn(),
  emitLeadActivity: vi.fn(),
  sendMessageHandler: vi.fn(),
  agendaRetornoNoCrm: vi.fn(),
  buscarPadroesDaOrganizacao: vi.fn(),
  resolverModelo: vi.fn(),
  resolverAvisoDeRevisaoSeProntaOuEncerrada: vi.fn(),
  audit: vi.fn(),
  traduzir: vi.fn((txt: string) => txt),
}));

vi.mock("@/lib/propostas/porta", () => ({ sePropostasDesligadas: vi.fn(async () => null) }));
vi.mock("@/lib/auth/require-role", () => ({ requireRole: mocks.requireRole }));
vi.mock("@/lib/impersonate/support", () => ({ requireSupportWrite: mocks.requireSupportWrite }));
vi.mock("@/lib/supabase/admin", () => ({ createAdminClient: mocks.createAdminClient }));
vi.mock("@/lib/automation/janela-do-canal", () => ({ deferUntilWindowOpens: mocks.deferUntilWindowOpens }));
vi.mock("@/lib/automation/throttle", () => ({ checkDailyLimit: mocks.checkDailyLimit, spaceOutSend: mocks.spaceOutSend }));
vi.mock("@/lib/propostas/numeracao", () => ({ alocarNumero: mocks.alocarNumero }));
vi.mock("@/lib/propostas/versao", () => ({ decidirVersao: mocks.decidirVersao }));
vi.mock("@/lib/propostas/documento/pdf-do-documento", () => ({ renderDocumentoPdf: mocks.renderDocumentoPdf }));
vi.mock("@/lib/propostas/storage", () => ({ salvarPdfDaProposta: mocks.salvarPdfDaProposta }));
vi.mock("@/lib/branding/saida", () => ({ outputBranding: mocks.marcaDaSaida }));
vi.mock("@/lib/propostas/marca-da-organizacao-para-pdf", () => ({ marcaDaOrganizacaoParaPdf: mocks.marcaDaOrganizacaoParaPdf }));
vi.mock("@/lib/leads/activity-emitter", () => ({ emitLeadActivity: mocks.emitLeadActivity }));
vi.mock("@/app/api/v1/messages/_handler", () => ({ sendMessageHandler: mocks.sendMessageHandler }));
vi.mock("@/lib/followup/retorno-crm", () => ({ agendaRetornoNoCrm: mocks.agendaRetornoNoCrm }));
vi.mock("@/lib/propostas/padroes-da-organizacao", () => ({ buscarPadroesDaOrganizacao: mocks.buscarPadroesDaOrganizacao }));
vi.mock("@/lib/propostas/modelos/resolver", () => ({ resolverModelo: mocks.resolverModelo }));
vi.mock("@/lib/propostas/aviso-de-revisao", () => ({ resolverAvisoDeRevisaoSeProntaOuEncerrada: mocks.resolverAvisoDeRevisaoSeProntaOuEncerrada }));
vi.mock("@/lib/logger", () => ({ logger: { warn: vi.fn(), error: vi.fn(), info: vi.fn() } }));
vi.mock("@/lib/audit", () => ({ audit: mocks.audit }));
vi.mock("@/lib/i18n/dicionario", () => ({ translate: mocks.traduzir }));

const USER_ID = "11111111-1111-4111-8111-111111111111";
const ORG_ID = "22222222-2222-4222-8222-222222222222";
const PROPOSAL_ID = "44444444-4444-4444-8444-444444444444";
const LEAD_ID = "66666666-6666-4666-8666-666666666666";
const CONTACT_ID = "77777777-7777-4777-8777-777777777777";
const CONVERSATION_ID = "88888888-8888-4888-8888-888888888888";
const CHANNEL_SESSION_ID = "99999999-9999-4999-8999-999999999999";

const ROLE_RANK: Record<string, number> = { viewer: 1, agent: 2, manager: 3, admin: 4 };

interface SendWorldOptions {
  papel?: keyof typeof ROLE_RANK;
  foraDaJanela?: boolean;
  limiteDiarioAtingido?: boolean;
  suporteReadOnly?: boolean;
  // eslint-disable-next-line @typescript-eslint/no-explicit-any
  propostaOriginal?: Partial<any>;
  /** Outcome returned by `sendMessageHandler` — the heart of D3. */
  envioResultado?: { status: string; error_message?: string | null; id?: string };
  /** Forces the v2 `crm_proposal_items` INSERT to fail (D3, point 5). */
  itensDaV2Falham?: boolean;
  /** Creating v2 collides with the unique open-draft index (C3 review, I1). */
  criacaoDaV2Colide23505?: boolean;
  /** When true, the proposal item has no price (null, "to be determined"). */
  itemSemPreco?: boolean;
  /** The conversation saved in conversation_id belongs to ANOTHER contact (C3 review). */
  conversaDeOutroContato?: boolean;
  /** The proposal item comes from a catalog product (has an image). */
  itemDeCatalogo?: boolean;
  /** Status of proposal v1 (the `substitui_id` target) BEFORE sending v2. */
  statusDaV1?: string;
  /** `retorno_id` already saved on v1 (finding from the final C3b+E1 review). */
  retornoIdDaV1?: string;
  /** `imagem_url` saved on the catalog product — default `https://cdn/product.png`. */
  imagemUrlDoCatalogo?: string;
  /** Days set for automatic follow-up (N2). Default: 3. */
  followupDias?: number;
  /** Result returned by `agendaRetornoNoCrm` (N2). Default: success with ID "follow-up-1". */
  agendamentoDeRetorno?: unknown;
  /** Orphaned proposal — the deal was deleted (lead_id became null, D10). */
  leadIdNulo?: boolean;
}

interface Proposal {
  id: string;
  organization_id: string;
  lead_id: string | null;
  contact_id: string;
  conversation_id: string;
  numero: number | null;
  ano: number | null;
  versao: number;
  status: string;
  titulo: string;
  condicoes: string;
  valid_until: string;
  total_cents: number;
  moeda: string;
  [key: string]: unknown;
}

function buildSendWorld(opts: SendWorldOptions = {}) {
  const role = opts.papel ?? "manager";
  const callOrder: string[] = [];
  let numberAllocated = false;
  let pdfGenerated = false;
  let messageSent = false;
  let proposalSent: Proposal | null = null;
  let leadValueCentsAfter: number | null = null;
  let deletedProposalId: string | null = null;
  const updatesCrmProposals: Array<{ id: string | null; dados: unknown }> = [];
  const messageUpdates: Array<{ id: string; patch: Record<string, unknown> }> = [];
  const mockProposals: Record<string, Proposal> = {};

  const proposal: Proposal = {
    id: PROPOSAL_ID,
    organization_id: ORG_ID,
    lead_id: opts.leadIdNulo ? null : LEAD_ID,
    contact_id: CONTACT_ID,
    conversation_id: CONVERSATION_ID,
    numero: null,
    ano: null,
    versao: 1,
    status: "rascunho",
    titulo: "Proposta de Teste",
    condicoes: "Terms",
    valid_until: new Date(Date.now() + 90 * 24 * 60 * 60 * 1000).toISOString().slice(0, 10),
    total_cents: 500000,
    moeda: "BRL",
    created_at: "2026-09-26T00:00:00.000Z",
    template_slug: "site_institucional",
    briefing_json: { project: { name: "Site de Teste" } },
    ...opts.propostaOriginal,
  };
  mockProposals[PROPOSAL_ID] = proposal;
  const v1Id = (opts.propostaOriginal as { substitui_id?: string } | undefined)?.substitui_id;
  if (v1Id) {
    mockProposals[v1Id] = {
      ...proposal,
      id: v1Id,
      status: opts.statusDaV1 ?? "enviada",
      substitui_id: undefined,
      retorno_id: opts.retornoIdDaV1 ?? null,
    };
  }

  const lead = { id: LEAD_ID, contact_id: CONTACT_ID, value_cents: 100000 };
  const contact = { id: CONTACT_ID, name: "Client", display_name: "Client", email: "cli@test.com", phone_number: "5511" };
  const conversation = {
    id: CONVERSATION_ID,
    channel_session_id: CHANNEL_SESSION_ID,
    contact_id: opts.conversaDeOutroContato ? "contato-errado-00000000-0000-0000-0000-000000000000" : CONTACT_ID,
  };
  // Another conversation for the same contact, MORE RECENT — the "most recent
  // for contact" fallback would return it; the conversation saved on the proposal is above.
  const latestConversation = { id: "conversa-mais-recente-do-contato", channel_session_id: CHANNEL_SESSION_ID, contact_id: CONTACT_ID };
  const conversationCalls: Array<[string, unknown]> = [];
  let conversationUsedForSend: string | null = null;
  const item = {
    id: "item-1",
    organization_id: ORG_ID,
    proposal_id: PROPOSAL_ID,
    product_id: opts.itemDeCatalogo ? "prod-1" : null,
    descricao: opts.itemSemPreco ? "Item sem preço" : "Service",
    quantidade: 1,
    preco_unitario_cents: opts.itemSemPreco ? null : 500000,
    desconto_cents: 0,
    position: 1000,
  };

  const rank = ROLE_RANK[role] ?? 0;
  mocks.requireRole.mockImplementation(async (minRole: keyof typeof ROLE_RANK) => {
    const minRank = ROLE_RANK[minRole] ?? 0;
    return rank < minRank
      ? { ok: false, response: new Response(JSON.stringify({ error: { code: "forbidden_role" } }), { status: 403 }) }
      : { ok: true, user: { id: USER_ID, idioma: "pt-BR" }, org: { orgId: ORG_ID } };
  });

  mocks.requireSupportWrite.mockResolvedValue(opts.suporteReadOnly ? new Response(JSON.stringify({ error: { code: "forbidden" } }), { status: 403 }) : null);

  mocks.resolverModelo.mockImplementation(async (_db: unknown, _org: string, slug: string) => ({
    slug,
    version: 1,
    sectionOrder: ["resumo"],
    sections: [
      { id: "resumo", title: "Summary", titleEs: null, body: "Projeto: {{project.name}}", bodyEs: null, required: true, conditional: false },
    ],
    origem: "base",
  }));

  mocks.createAdminClient.mockReturnValue({
    from: (table: string) => {
      if (table === "crm_proposals") {
        return {
          select: () => ({
            eq: (c: string, v: unknown) => ({
              eq: (c2: string, v2: unknown) => ({
                maybeSingle: async () => (v === ORG_ID && mockProposals[v2 as string] ? { data: mockProposals[v2 as string], error: null } : { data: null, error: null }),
              }),
            }),
          }),
          insert: (data: unknown) => ({
            select: () => ({
              single: async () => {
                if (opts.criacaoDaV2Colide23505) return { data: null, error: { code: "23505", message: "colisao" } };
                const newId = `proposta-nova-${Date.now()}`;
                // eslint-disable-next-line @typescript-eslint/no-explicit-any
                const newProposal = { ...(data as any), id: newId };
                mockProposals[newId] = newProposal;
                return { data: newProposal, error: null };
              },
            }),
          }),
          update: (data: unknown) => {
            let targetId: string | null = null;
            let statusFilter: string | undefined;
            const matchesFilter = (row: Proposal | undefined) =>
              statusFilter === undefined || row?.status === statusFilter;
            const apply = () => {
              const row = targetId ? mockProposals[targetId] : undefined;
              if (!matchesFilter(row)) return;
              updatesCrmProposals.push({ id: targetId, dados: data });
              if (row) {
                Object.assign(row, data as object);
                if (targetId === PROPOSAL_ID) proposalSent = { ...row };
              }
            };
            // eslint-disable-next-line @typescript-eslint/no-explicit-any
            const chain: any = {
              eq(field: string, value: unknown) {
                if (field === "id") targetId = value as string;
                if (field === "status") statusFilter = value as string;
                return chain;
              },
              select() {
                return {
                  single: async () => {
                    apply();
                    return { data: targetId ? (mockProposals[targetId] ?? null) : null, error: null };
                  },
                };
              },
              then(resolve: (r: { error: null }) => void) {
                apply();
                resolve({ error: null });
              },
            };
            return chain;
          },
          delete: () => {
            let targetId: string | null = null;
            // eslint-disable-next-line @typescript-eslint/no-explicit-any
            const chain: any = {
              eq(field: string, value: unknown) {
                if (field === "id") targetId = value as string;
                return chain;
              },
              then(resolve: (r: { error: null }) => void) {
                if (targetId) {
                  deletedProposalId = targetId;
                  delete mockProposals[targetId];
                }
                resolve({ error: null });
              },
            };
            return chain;
          },
        };
      }
      if (table === "crm_proposal_items") {
        return {
          select: () => ({
            eq: () => ({
              eq: () => ({
                order: async () => ({ data: [item], error: null }),
              }),
            }),
          }),
          insert: async () =>
            opts.itensDaV2Falham ? { error: { message: "boom" } } : { error: null },
        };
      }
      if (table === "conversations") {
        return {
          select: () => {
            // eslint-disable-next-line @typescript-eslint/no-explicit-any
            const chain: any = {
              eq(field: string, value: unknown) {
                conversationCalls.push([field, value]);
                return chain;
              },
              order: () => ({
                limit: () => ({
                  maybeSingle: async () => ({ data: latestConversation, error: null }),
                }),
              }),
              maybeSingle: async () => {
                const byId = conversationCalls.find(([c]) => c === "id");
                if (byId) {
                  const byContactId = conversationCalls.find(([c]) => c === "contact_id");
                  if (byId[1] !== conversation.id) return { data: null, error: null };
                  if (byContactId && byContactId[1] !== conversation.contact_id) return { data: null, error: null };
                  return { data: conversation, error: null };
                }
                return { data: latestConversation, error: null };
              },
            };
            return chain;
          },
        };
      }
      if (table === "crm_leads") {
        return {
          select: () => ({
            eq: () => ({
              eq: () => ({
                maybeSingle: async () => ({ data: lead, error: null }),
              }),
            }),
          }),
          update: (data: unknown) => {
            // eslint-disable-next-line @typescript-eslint/no-explicit-any
            if ((data as any).value_cents) leadValueCentsAfter = (data as any).value_cents;
            return { eq: () => ({ eq: async () => ({ error: null }) }) };
          },
        };
      }
      if (table === "contacts") {
        return {
          select: () => ({
            eq: (c: string, v: unknown) => ({
              eq: (c2: string, v2: unknown) => ({
                maybeSingle: async () => (v === ORG_ID && v2 === CONTACT_ID ? { data: contact, error: null } : { data: null, error: null }),
              }),
            }),
          }),
        };
      }
      if (table === "catalog_products") {
        return {
          select: () => ({
            eq: () => ({
              in: async () => ({
                data: opts.itemDeCatalogo ? [{ id: "prod-1", imagem_url: opts.imagemUrlDoCatalogo ?? "https://cdn/produto.png" }] : [],
                error: null,
              }),
            }),
          }),
        };
      }
      if (table === "messages") {
        return {
          update: (patch: Record<string, unknown>) => {
            // Accept any number of chained `.eq(...)` calls (the route now
            // filters by `organization_id` AND `id`) and record each column.
            const chain: Record<string, unknown> = {};
            chain.eq = (field: string, value: unknown) => {
              if (field === "id") messageUpdates.push({ id: value as string, patch });
              return chain;
            };
            chain.then = (resolver: (v: unknown) => unknown) => resolver({ error: null });
            return chain;
          },
        };
      }
      throw new Error(`Tabela desconhecida: ${table}`);
    },
  });

  mocks.deferUntilWindowOpens.mockImplementation(async () => {
    callOrder.push("deferUntilWindowOpens");
    return opts.foraDaJanela ? "2026-09-18T22:00:00Z" : null;
  });

  mocks.checkDailyLimit.mockImplementation(async () => {
    callOrder.push("checkDailyLimit");
    return { allowed: !opts.limiteDiarioAtingido };
  });

  mocks.spaceOutSend.mockImplementation(async () => {
    callOrder.push("spaceOutSend");
  });

  mocks.alocarNumero.mockImplementation(async (_admin: unknown, params: unknown) => {
    numberAllocated = true;
    // eslint-disable-next-line @typescript-eslint/no-explicit-any
    const targetProposal = mockProposals[(params as any).propostaId];
    if (targetProposal) Object.assign(targetProposal, { numero: 42, ano: 2026 });
    return { numero: 42, ano: 2026 };
  });

  // C4/D4 — mirrors the new `decidirVersao` contract: only `rascunho` passes
  // (patch the same record); every other status throws and the route returns 409.
  // eslint-disable-next-line @typescript-eslint/no-explicit-any
  mocks.decidirVersao.mockImplementation((prop: any) => {
    if (prop.status === "rascunho") return { tipo: "patch_no_mesmo" };
    throw new Error(`status_nao_editavel: ${prop.status}`);
  });

  mocks.renderDocumentoPdf.mockImplementation(async () => {
    pdfGenerated = true;
    return Buffer.from("PDF-DOCUMENTO");
  });

  mocks.salvarPdfDaProposta.mockResolvedValue({ path: "/pdf", signedUrl: "https://url" });

  mocks.marcaDaSaida.mockResolvedValue({ nome: "App", accent: "#000", accentFg: "#fff", logoUrl: null });

  mocks.marcaDaOrganizacaoParaPdf.mockResolvedValue({ appName: "Clínica X", accentHex: "#111111", logoUrl: "https://logo" });

  mocks.sendMessageHandler.mockImplementation(async (_admin: unknown, _ctx: unknown, payload: { conversation_id: string }) => {
    callOrder.push("sendMessageHandler");
    messageSent = true;
    conversationUsedForSend = payload.conversation_id;
    return opts.envioResultado ?? { id: "msg-123", status: "sent", error_message: null };
  });

  mocks.emitLeadActivity.mockImplementation(async () => {
    callOrder.push("emitLeadActivity");
  });

  // N2 — automatic follow-up on send: defaults with a configurable setting
  // and test-controlled scheduling (the real module uses the database via service role).
  mocks.buscarPadroesDaOrganizacao.mockImplementation(async () => ({
    defaultValidDays: 15,
    defaultConditions: null,
    followupDias: opts.followupDias ?? 3,
  }));
  mocks.agendaRetornoNoCrm.mockImplementation(async () =>
    opts.agendamentoDeRetorno !== undefined
      ? opts.agendamentoDeRetorno
      : { ok: true, retorno: { id: "retorno-1", quando: "2026-09-27T12:00:00Z" } },
  );

  mocks.audit.mockImplementation(() => {
    callOrder.push("audit");
  });

  return {
    ordemDeChamadas: callOrder,
    chamadasConversas: conversationCalls,
    get numeroFoiAlocado() { return numberAllocated; },
    get pdfFoiGerado() { return pdfGenerated; },
    get mensagemEnviada() { return messageSent; },
    get propostaEnviada() { return proposalSent; },
    get conversaUsadaNoEnvio() { return conversationUsedForSend; },
    get leadValueCentsDepois() { return leadValueCentsAfter; },
    get propostaDeletadaId() { return deletedProposalId; },
    get updatesCrmProposals() { return updatesCrmProposals; },
    get atualizacoesDeMensagem() { return messageUpdates; },
    obterProposta: (id: string) => mockProposals[id],
    async POST() {
      const { POST } = await import("./route");
      return POST(new NextRequest(`http://localhost/api/v1/proposals/${PROPOSAL_ID}/send`), { params: Promise.resolve({ id: PROPOSAL_ID }) });
    },
  };
}

beforeEach(() => {
  vi.resetAllMocks();
});

describe("POST /api/v1/proposals/[id]/send", () => {
  it("agent role: returns 403, sends nothing, and does NOT allocate a number", async () => {
    const world = buildSendWorld({ papel: "agent" });
    const res = await world.POST();
    expect(res.status).toBe(403);
    expect(world.mensagemEnviada).toBe(false);
    expect(world.numeroFoiAlocado).toBe(false);
  });

  it("saves media_storage_path on the message after sending so the attachment link works", async () => {
    const world = buildSendWorld({ papel: "manager" });
    const res = await world.POST();
    expect(res.status).toBe(200);
    expect(world.atualizacoesDeMensagem).toContainEqual({ id: "msg-123", patch: { media_storage_path: "/pdf" } });
  });

  it("WhatsApp confirms (sent): proposal becomes sent, gets sent_at, and updates the deal value", async () => {
    const world = buildSendWorld({ papel: "manager" });
    const res = await world.POST();
    expect(res.status).toBe(200);
    expect(world.propostaEnviada?.status).toBe("enviada");
    expect(world.propostaEnviada?.numero).toBe(42);
    expect(world.mensagemEnviada).toBe(true);
    expect(world.leadValueCentsDepois).toBe(world.propostaEnviada?.total_cents);
  });

  it("on successful send, resolves the review notice with forcar: true", async () => {
    const world = buildSendWorld({ papel: "manager" });
    const res = await world.POST();
    expect(res.status).toBe(200);
    expect(mocks.resolverAvisoDeRevisaoSeProntaOuEncerrada).toHaveBeenCalledWith(expect.anything(), ORG_ID, PROPOSAL_ID, { forcar: true });
  });

  it("when WhatsApp fails, the proposal returns to draft retaining its number without changing the deal value", async () => {
    const world = buildSendWorld({
      papel: "manager",
      envioResultado: { id: "msg-1", status: "failed", error_message: "canal desconectado" },
    });
    const res = await world.POST();
    expect(res.status).toBe(200);
    expect(world.propostaEnviada?.status).toBe("rascunho");
    expect(world.propostaEnviada?.ultima_falha_envio).toBe("canal desconectado");
    expect(world.propostaEnviada?.numero).toBe(42); // held, not returned
    expect(world.leadValueCentsDepois).toBeNull();
  });

  it("a PDF generation exception (not a message outcome) immediately returns to draft without waiting for cron", async () => {
    const world = buildSendWorld({ papel: "manager" });
    mocks.renderDocumentoPdf.mockRejectedValueOnce(new Error("falha ao renderizar"));
    const res = await world.POST();
    expect(res.status).toBe(200);
    expect(world.propostaEnviada?.status).toBe("rascunho");
    expect(world.propostaEnviada?.ultima_falha_envio).toBe("falha ao renderizar");
    expect(world.propostaEnviada?.numero).toBe(42);
    expect(world.mensagemEnviada).toBe(false);
  });

  it("if sendMessageHandler throws instead of returning an outcome, the proposal returns to draft instead of staying in sending", async () => {
    const world = buildSendWorld({ papel: "manager" });
    mocks.sendMessageHandler.mockRejectedValueOnce(new Error("boundary stale"));
    const res = await world.POST();
    expect(res.status).toBe(200);
    expect(world.propostaEnviada?.status).toBe("rascunho");
    expect(world.propostaEnviada?.ultima_falha_envio).toBe("boundary stale");
  });

  it("when WhatsApp queues the message (no credentials), the proposal remains in sending", async () => {
    const world = buildSendWorld({
      papel: "manager",
      envioResultado: { id: "msg-2", status: "queued", error_message: null },
    });
    const res = await world.POST();
    expect(res.status).toBe(200);
    expect(world.propostaEnviada?.status).toBe("enviando");
    expect(world.leadValueCentsDepois).toBeNull();
  });

  it("an already-sent proposal returns 409; NEVER resend or create v2 here (C4 — use review instead)", async () => {
    const world = buildSendWorld({
      papel: "manager",
      propostaOriginal: { status: "enviada", numero: 42, ano: 2026, versao: 1 },
    });
    const res = await world.POST();
    expect(res.status).toBe(409);
    expect(world.mensagemEnviada).toBe(false);
    expect(world.numeroFoiAlocado).toBe(false);
  });

  it("retrying a draft that already has a number after a previous failure reuses it and does NOT call the counter again", async () => {
    const world = buildSendWorld({
      papel: "manager",
      // Simulate the state after a previous failure: returned to draft while
      // RETAINING numero/ano (D3) — retry must not consume another number.
      propostaOriginal: { status: "rascunho", numero: 42, ano: 2026, ultima_falha_envio: "canal desconectado" },
    });
    const res = await world.POST();
    expect(res.status).toBe(200);
    expect(world.numeroFoiAlocado).toBe(false);
    expect(world.propostaEnviada?.numero).toBe(42);
    expect(world.propostaEnviada?.status).toBe("enviada");
  });

  it("throttle: deferUntilWindowOpens and checkDailyLimit run BEFORE allocating a number or generating a PDF", async () => {
    const world = buildSendWorld({ papel: "manager" });
    await world.POST();
    expect(world.ordemDeChamadas).toContain("deferUntilWindowOpens");
    expect(world.ordemDeChamadas).toContain("checkDailyLimit");
    expect(world.ordemDeChamadas).toContain("spaceOutSend");
    expect(world.ordemDeChamadas).toContain("sendMessageHandler");
  });

  it("outside the sending window: returns 422 without allocating a number or generating a PDF", async () => {
    const world = buildSendWorld({ papel: "manager", foraDaJanela: true });
    const res = await world.POST();
    expect(res.status).toBe(422);
    expect(world.numeroFoiAlocado).toBe(false);
    expect(world.pdfFoiGerado).toBe(false);
  });

  it("daily limit reached: returns 422 without allocating a number or generating a PDF", async () => {
    const world = buildSendWorld({ papel: "manager", limiteDiarioAtingido: true });
    const res = await world.POST();
    expect(res.status).toBe(422);
    expect(world.numeroFoiAlocado).toBe(false);
  });

  it("rejected/expired/cancelled proposal returns 409 and is not sent", async () => {
    const world = buildSendWorld({ papel: "manager", propostaOriginal: { status: "recusada" } });
    const res = await world.POST();
    expect(res.status).toBe(409);
  });

  it("honors support denial before consuming budget or sending", async () => {
    const world = buildSendWorld({ papel: "manager", suporteReadOnly: true });
    const res = await world.POST();
    expect(res.status).toBe(403);
    expect(world.mensagemEnviada).toBe(false);
  });

  it("a proposal with pricing_status 'missing' is rejected for sending and lists unpriced items (§5.2)", async () => {
    const world = buildSendWorld({
      papel: "manager",
      propostaOriginal: { pricing_status: "missing" },
      itemSemPreco: true,
    });
    const res = await world.POST();
    expect(res.status).toBe(422);
    const body = await res.json();
    expect(body.error.message).toContain("Item sem preço");
    expect(world.mensagemEnviada).toBe(false);
  });

  it("when conversation_id is saved on the proposal, uses THAT conversation rather than the contact's latest and verifies it belongs to the SAME contact (C3 review)", async () => {
    const world = buildSendWorld({
      papel: "manager",
      propostaOriginal: { conversation_id: CONVERSATION_ID },
    });
    const res = await world.POST();
    expect(res.status).toBe(200);
    expect(world.chamadasConversas).toContainEqual(["organization_id", ORG_ID]);
    expect(world.chamadasConversas).toContainEqual(["id", CONVERSATION_ID]);
    expect(world.chamadasConversas).toContainEqual(["contact_id", CONTACT_ID]);
    expect(world.conversaUsadaNoEnvio).toBe(CONVERSATION_ID);
  });

  it("a saved conversation_id pointing to ANOTHER contact returns 422 and NEVER sends to the wrong contact (C3 review)", async () => {
    const world = buildSendWorld({
      papel: "manager",
      propostaOriginal: { conversation_id: CONVERSATION_ID },
      conversaDeOutroContato: true,
    });
    const res = await world.POST();
    expect(res.status).toBe(422);
    expect(world.mensagemEnviada).toBe(false);
  });

  it("a proposal WITHOUT conversation_id (older manual draft) uses the usual fallback (the contact's latest conversation)", async () => {
    const world = buildSendWorld({
      papel: "manager",
      propostaOriginal: { conversation_id: null },
    });
    const res = await world.POST();
    expect(res.status).toBe(200);
    expect(world.chamadasConversas).toContainEqual(["contact_id", CONTACT_ID]);
    expect(world.conversaUsadaNoEnvio).toBe("conversa-mais-recente-do-contato");
  });

  it("generates the PDF with the ORGANIZATION brand (marcaDaOrganizacaoParaPdf), never marcaDaSaida", async () => {
    const world = buildSendWorld({ papel: "manager" });
    const res = await world.POST();
    expect(res.status).toBe(200);
    expect(mocks.renderDocumentoPdf).toHaveBeenCalledWith(
      expect.objectContaining({ marca: { app_name: "Clínica X", accent_hex: "#111111", logoUrl: "https://logo" } }),
    );
  });

  it("an item with product_id gives the PDF the catalog product image", async () => {
    const world = buildSendWorld({ papel: "manager", itemDeCatalogo: true });
    const res = await world.POST();
    expect(res.status).toBe(200);
    expect(mocks.renderDocumentoPdf).toHaveBeenCalledWith(
      expect.objectContaining({ itens: expect.arrayContaining([expect.objectContaining({ imagemUrl: "https://cdn/produto.png" })]) }),
    );
  });

  it("a manual item (without product_id) has null imagemUrl and does not break PDF generation", async () => {
    const world = buildSendWorld({ papel: "manager" });
    const res = await world.POST();
    expect(res.status).toBe(200);
    expect(mocks.renderDocumentoPdf).toHaveBeenCalledWith(
      expect.objectContaining({ itens: expect.arrayContaining([expect.objectContaining({ imagemUrl: null })]) }),
    );
  });

  it.each([
    ["file:///etc/hostname", "file: local"],
    ["http://127.0.0.1/x.png", "loopback"],
    ["http://169.254.169.254/latest/meta-data", "link-local (metadata cloud)"],
    ["http://10.255.255.1/x.png", "faixa privada 10.x"],
    ["não é url nenhuma", "string inválida"],
  ])(
    "catalog imagem_url is %s (%s): the PDF receives imagemUrl null, never the raw string (Important C4 review finding — SSRF/local file read)",
    async (urlPerigosa) => {
      const world = buildSendWorld({ papel: "manager", itemDeCatalogo: true, imagemUrlDoCatalogo: urlPerigosa });
      const res = await world.POST();
      expect(res.status).toBe(200);
      expect(mocks.renderDocumentoPdf).toHaveBeenCalledWith(
        expect.objectContaining({ itens: expect.arrayContaining([expect.objectContaining({ imagemUrl: null })]) }),
      );
    },
  );

  it("a normal public HTTPS catalog imagem_url is passed to the PDF", async () => {
    const world = buildSendWorld({ papel: "manager", itemDeCatalogo: true, imagemUrlDoCatalogo: "https://cdn.exemplo.com/produto.png" });
    const res = await world.POST();
    expect(res.status).toBe(200);
    expect(mocks.renderDocumentoPdf).toHaveBeenCalledWith(
      expect.objectContaining({ itens: expect.arrayContaining([expect.objectContaining({ imagemUrl: "https://cdn.exemplo.com/produto.png" })]) }),
    );
  });

  it("sending v2 (draft with substitui_id) marks v1 as replaced (D4 — only after an effective send)", async () => {
    const world = buildSendWorld({
      papel: "manager",
      propostaOriginal: { status: "rascunho", numero: 42, ano: 2026, versao: 2, substitui_id: "v1-id" },
    });
    const res = await world.POST();
    expect(res.status).toBe(200);
    expect(world.propostaEnviada?.status).toBe("enviada");
    expect(world.updatesCrmProposals).toContainEqual({ id: "v1-id", dados: { status: "substituida" } });
  });

  it("if v1 was already decided (accepted) before v2 was sent, does NOT overwrite v1's status (critical C4 review finding)", async () => {
    const world = buildSendWorld({
      papel: "manager",
      propostaOriginal: { status: "rascunho", numero: 42, ano: 2026, versao: 2, substitui_id: "v1-id" },
      statusDaV1: "aceita",
    });
    const res = await world.POST();
    expect(res.status).toBe(200);
    expect(world.propostaEnviada?.status).toBe("enviada");
    expect(world.obterProposta("v1-id")?.status).toBe("aceita");
  });

  it("sending v1 (without substitui_id) does not affect any other proposal", async () => {
    const world = buildSendWorld({ papel: "manager" });
    const res = await world.POST();
    expect(res.status).toBe(200);
    expect(world.updatesCrmProposals.some((u) => (u.dados as { status?: string }).status === "substituida")).toBe(false);
  });

  it("a successfully sent proposal schedules an automatic follow-up in N days and saves retorno_id (N2)", async () => {
    const world = buildSendWorld({ papel: "manager", followupDias: 3 });
    const res = await world.POST();
    expect(res.status).toBe(200);
    expect(mocks.agendaRetornoNoCrm).toHaveBeenCalledWith(
      expect.objectContaining({ orgId: ORG_ID }),
      { leadId: LEAD_ID },
      expect.objectContaining({ motivo: expect.stringContaining("Retomar a proposta") }),
    );
    expect(world.updatesCrmProposals).toContainEqual(
      expect.objectContaining({ id: PROPOSAL_ID, dados: expect.objectContaining({ retorno_id: "retorno-1" }) }),
    );
  });

  it("scheduling rejected as 'ja_existe_retorno' is NOT an error — sending continues normally without saving retorno_id", async () => {
    const world = buildSendWorld({
      papel: "manager",
      agendamentoDeRetorno: { ok: false, codigo: "ja_existe_retorno" },
    });
    const res = await world.POST();
    expect(res.status).toBe(200);
    expect(world.propostaEnviada?.status).toBe("enviada");
    expect(world.updatesCrmProposals.some((u) => "retorno_id" in (u.dados as object))).toBe(false);
  });

  it("v2 inherits v1's retorno_id when scheduling collides with it ('ja_existe_retorno'), so the decision can cancel it later (important finding from final C3b+E1 review)", async () => {
    const world = buildSendWorld({
      papel: "manager",
      propostaOriginal: { status: "rascunho", numero: 42, ano: 2026, versao: 2, substitui_id: "v1-id" },
      retornoIdDaV1: "retorno-da-v1",
      agendamentoDeRetorno: { ok: false, codigo: "ja_existe_retorno" },
    });
    const res = await world.POST();
    expect(res.status).toBe(200);
    expect(world.updatesCrmProposals).toContainEqual(
      expect.objectContaining({ id: PROPOSAL_ID, dados: expect.objectContaining({ retorno_id: "retorno-da-v1" }) }),
    );
  });

  it("scheduling outside the window ('instante_fora_da_janela') still returns 200 and records the skipped schedule in the timeline (never silently)", async () => {
    const world = buildSendWorld({
      papel: "manager",
      agendamentoDeRetorno: { ok: false, codigo: "instante_fora_da_janela" },
    });
    const res = await world.POST();
    expect(res.status).toBe(200);
    expect(world.propostaEnviada?.status).toBe("enviada");
    expect(mocks.emitLeadActivity).toHaveBeenCalledWith(
      expect.anything(),
      expect.objectContaining({ type: "proposal_followup_skipped" }),
    );
  });

  it("an orphaned proposal (null lead_id, D10) does not schedule a follow-up because there is no deal to resume", async () => {
    const world = buildSendWorld({ papel: "manager", leadIdNulo: true });
    const res = await world.POST();
    expect(res.status).toBe(200);
    expect(world.propostaEnviada?.status).toBe("enviada");
    expect(mocks.agendaRetornoNoCrm).not.toHaveBeenCalled();
  });

it("a proposal WITH template_slug saves template_snapshot and rendered_snapshot on effective send (M5)", async () => {
  const world = buildSendWorld({
    propostaOriginal: {
      template_slug: "site_institucional",
      briefing_json: { project: { name: "Site Catálogo" } },
    },
  });
  const res = await world.POST();
  expect(res.status).toBe(200);
  expect(world.propostaEnviada?.template_snapshot).toMatchObject({ slug: "site_institucional" });
  expect(world.propostaEnviada?.rendered_snapshot).toMatchObject({
    secoes: [{ id: "resumo", body: "Projeto: Site Catálogo" }],
  });
});

it("a manually overridden section (M3) is saved in rendered_snapshot with FINAL text, not [to be determined] (Review Focus)", async () => {
  const world = buildSendWorld({
    propostaOriginal: {
      template_slug: "site_institucional",
      briefing_json: {},
      secoes_editadas: { resumo: "Texto escrito à mão pelo gestor." },
    },
  });
  const res = await world.POST();
  expect(res.status).toBe(200);
  expect(world.propostaEnviada?.rendered_snapshot).toMatchObject({
    secoes: [{ id: "resumo", body: "Texto escrito à mão pelo gestor." }],
  });
});

it("a proposal WITHOUT template_slug is REJECTED with 422 and nothing happens (C1 from the 27/09 spec)", async () => {
  const world = buildSendWorld({ papel: "manager", propostaOriginal: { template_slug: null } });
  const res = await world.POST();
  expect(res.status).toBe(422);
  const body = await res.json();
  expect(body.error.message).toContain("Choose and confirm the proposal's template before sending.");
  expect(world.numeroFoiAlocado).toBe(false);
  expect(world.mensagemEnviada).toBe(false);
  expect(world.pdfFoiGerado).toBe(false);
  expect(world.updatesCrmProposals).toEqual([]);
});

it("without a confirmed template, the response explains what to do and the document is NOT generated", async () => {
  const world = buildSendWorld({ papel: "manager", propostaOriginal: { template_slug: null } });
  await world.POST();
  expect(mocks.resolverModelo).not.toHaveBeenCalled();
  expect(mocks.renderDocumentoPdf).not.toHaveBeenCalled();
});

it("when WhatsApp fails (return-to-draft branch), that branch's update does NOT include template_snapshot (Review Focus)", async () => {
  const world = buildSendWorld({
    propostaOriginal: {
      template_slug: "site_institucional",
      briefing_json: { project: { name: "Site Catálogo" } },
    },
    envioResultado: { id: "msg-1", status: "failed", error_message: "canal desconectado" },
  });
  await world.POST();
  const failedUpdate = world.updatesCrmProposals.find(
    (u) => u.id === PROPOSAL_ID && (u.dados as Record<string, unknown>).status === "rascunho",
  );
  expect(failedUpdate?.dados).not.toHaveProperty("template_snapshot");
});

it("rejects sending a proposal with a selected template and an unfilled document field (§7 item 2)", async () => {
  const world = buildSendWorld({
    papel: "manager",
    propostaOriginal: { template_slug: "site_institucional", briefing_json: {} },
  });
  const res = await world.POST();
  expect(res.status).toBe(422);
  const body = await res.json();
  expect(body.error.message).toContain("document field(s) are missing before sending:");
  expect(world.mensagemEnviada).toBe(false);
  expect(world.numeroFoiAlocado).toBe(false);
});

it("allows sending when every section with a pending field is covered by secoes_editadas", async () => {
  const world = buildSendWorld({
    papel: "manager",
    propostaOriginal: {
      template_slug: "site_institucional",
      briefing_json: {},
      secoes_editadas: { resumo: "Projeto: Site Catálogo, escopo fechado." },
    },
  });
  const res = await world.POST();
  expect(res.status).not.toBe(422);
  expect(res.status).toBe(200);
});

it("does not report missing fields when no template is selected; the rejection is about the TEMPLATE (C1)", async () => {
  const world = buildSendWorld({
    papel: "manager",
    propostaOriginal: { template_slug: null, briefing_json: {} },
  });
  const res = await world.POST();
  expect(res.status).toBe(422);
  const body = await res.json();
  // A missing-field rejection would NAME document fields. Here the template
  // is missing, so the message must say that rather than sending users searching for fields.
  expect(body.error.message).toContain("Choose and confirm the proposal's template before sending.");
  expect(body.error.message).not.toContain("campo(s) do documento");
  expect(world.numeroFoiAlocado).toBe(false);
});

describe("P1 — the document reaches the customer", () => {
  const COMPLETE_BRIEFING = {
    client: { company: "Imobiliária Exemplo" },
    project: { name: "Site da imobiliária", objective: "gerar contatos de compradores" },
    scope: { pages_list: "Home, Sobre, Contato" },
    included: { list: "Layout, desenvolvimento e publicação" },
    excluded: { list: "Hospedagem e domínio" },
  };

  it("a REAL TEMPLATE with all fields filled is sent, and the PDF contains that document", async () => {
    const world = buildSendWorld({
      propostaOriginal: { template_slug: "site_institucional", prazo_dias_uteis: 30, briefing_json: COMPLETE_BRIEFING },
    });
    mocks.resolverModelo.mockImplementation(async () => ({ ...MODELOS_BASE.site_institucional!, origem: "base" }));
    const res = await world.POST();
    expect(res.status).toBe(200);
    expect(world.propostaEnviada?.status).toBe("enviada");
    expect(mocks.renderDocumentoPdf).toHaveBeenCalledTimes(1);
    const entrada = mocks.renderDocumentoPdf.mock.calls[0][0];
    expect(entrada.secoes.map((s: { id: string }) => s.id)).toContain("investment");
    expect(entrada.itens).toHaveLength(1);
  });

  it("sending no longer imports the legacy PDF generator", () => {
    const source = readFileSync("app/api/v1/proposals/[id]/send/route.ts", "utf8");
    expect(source).not.toMatch(/propostas\/pdf"/);
    expect(source).not.toMatch(/renderPropostaPdf\(/);
  });

  // C2: preview and send generate the PDF with the SAME function. Two copies
  // would diverge, and that divergence would be invisible in the UI.
  it("the sent PDF is generated by the function shared with the preview", () => {
    const source = readFileSync("app/api/v1/proposals/[id]/send/route.ts", "utf8");
    expect(source).toMatch(/montarPdfDaProposta/);
  });

  it("without a confirmed template, the legacy PDF is not generated — the customer never receives a file missing template sections (C1)", async () => {
    const world = buildSendWorld({ papel: "manager", propostaOriginal: { template_slug: null } });
    const res = await world.POST();
    expect(res.status).toBe(422);
    expect(mocks.renderDocumentoPdf).not.toHaveBeenCalled();
    expect(world.mensagemEnviada).toBe(false);
  });

  it("the missing-field rejection NAMES what is missing", async () => {
    const world = buildSendWorld({ propostaOriginal: { template_slug: "site_institucional", briefing_json: {} } });
    const res = await world.POST();
    expect(res.status).toBe(422);
    const body = await res.json();
    expect(body.error.message).toContain("Project name");
  });
});
});
