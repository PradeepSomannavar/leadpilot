import { describe, expect, it } from "vitest";

import {
  carregarDestinatariosDaMensagem,
  destinatariosDaMensagem,
  usuarioRecebeAviso,
  type LeitorDeAtribuicao,
} from "./destinatarios-da-mensagem";

const ADMIN = "u-admin";

describe("destinatariosDaMensagem (regra pura)", () => {
  it("without atendente and without negócio open with dono → all", () => {
    expect(destinatariosDaMensagem({ atribuidoA: null, donosDeNegocioAberto: [], admins: [ADMIN] })).toEqual({
      tipo: "todos",
    });
  });

  it("negócio open without dono nãthe é atribuiçãthe → all", () => {
    expect(
      destinatariosDaMensagem({ atribuidoA: null, donosDeNegocioAberto: [null, ""], admins: [ADMIN] }),
    ).toEqual({ tipo: "todos" });
  });

  it("conversation atribuíof the → só the atendente and the admins", () => {
    expect(
      destinatariosDaMensagem({ atribuidoA: "u-ana", donosDeNegocioAberto: [], admins: [ADMIN, "u-admin2"] }),
    ).toEqual({ tipo: "restrito", userIds: ["u-ana", ADMIN, "u-admin2"] });
  });

  it("atendente of the conversation VENCE the dono of the negócio", () => {
    const d = destinatariosDaMensagem({ atribuidoA: "u-ana", donosDeNegocioAberto: ["u-bia"], admins: [ADMIN] });
    expect(d).toEqual({ tipo: "restrito", userIds: ["u-ana", ADMIN] });
  });

  it("without atendente: donos of the negócios abertos (all eles, without repetiçãthe) + admins", () => {
    const d = destinatariosDaMensagem({
      atribuidoA: null,
      donosDeNegocioAberto: ["u-bia", null, "u-caio", "u-bia"],
      admins: [ADMIN],
    });
    expect(d).toEqual({ tipo: "restrito", userIds: ["u-bia", "u-caio", ADMIN] });
  });

  it("atendente that também é admin nãthe aparece duas vezes", () => {
    const d = destinatariosDaMensagem({ atribuidoA: ADMIN, donosDeNegocioAberto: [], admins: [ADMIN] });
    expect(d).toEqual({ tipo: "restrito", userIds: [ADMIN] });
  });

  it("usuarioRecebeAviso: all avisa any the; restrito só the lista", () => {
    expect(usuarioRecebeAviso({ tipo: "todos" }, "u-qualquer")).toBe(true);
    const r = { tipo: "restrito" as const, userIds: ["u-ana", ADMIN] };
    expect(usuarioRecebeAviso(r, "u-ana")).toBe(true);
    expect(usuarioRecebeAviso(r, ADMIN)).toBe(true);
    expect(usuarioRecebeAviso(r, "u-outro-agente")).toBe(false);
  });
});

type Filter = [string, string, unknown];
type Response = { data: unknown; error?: { message: string } | null };

function stub(tables: Record<string, Response | ((filters: Filter[]) => Response)>) {
  const queries: Array<{ tabela: string; filtros: Filter[] }> = [];
  const db: LeitorDeAtribuicao = {
    from(table: string) {
      const registration = { tabela: table, filtros: [] as Filter[] };
      queries.push(registration);
      const respond = (): Response => {
        const t = tables[table];
        const r = typeof t === "function" ? t(registration.filtros) : t;
        return { data: r?.data ?? null, error: r?.error ?? null };
      };
      const q = {
        select: () => q,
        eq: (c: string, v: unknown) => (registration.filtros.push(["eq", c, v]), q),
        is: (c: string, v: unknown) => (registration.filtros.push(["is", c, v]), q),
        in: (c: string, v: unknown) => (registration.filtros.push(["in", c, v]), q),
        neq: (c: string, v: unknown) => (registration.filtros.push(["neq", c, v]), q),
        gte: (c: string, v: unknown) => (registration.filtros.push(["gte", c, v]), q),
        order: (c: string, o: unknown) => (registration.filtros.push(["order", c, o]), q),
        limit: (n: number) => (registration.filtros.push(["limit", "", n]), q),
        maybeSingle: async () => respond(),
        then: (ok: (v: unknown) => unknown, ko?: (e: unknown) => unknown) => Promise.resolve(respond()).then(ok, ko),
      };
      return q;
    },
  };
  return { db, consultas: queries };
}

describe("carregarDestinatariosDaMensagem", () => {
  it("conversation atribuíof the: nãthe consulta negócio, lê admins ativos of the org", async () => {
    const { db, consultas: queries } = stub({
      conversations: { data: { assigned_to_user_id: "u-ana", contact_id: "ct-1", is_group: false } },
      user_organizations: { data: [{ user_id: ADMIN }] },
    });
    const d = await carregarDestinatariosDaMensagem(db, "org-1", "conv-1");
    expect(d).toEqual({ tipo: "restrito", userIds: ["u-ana", ADMIN] });
    expect(queries.map((c) => c.tabela)).toEqual(["conversations", "user_organizations"]);
    const admins = queries[1]!.filtros;
    expect(admins).toContainEqual(["eq", "organization_id", "org-1"]);
    expect(admins).toContainEqual(["eq", "role", "admin"]);
    expect(admins).toContainEqual(["is", "revoked_at", null]);
  });

  it("without atendente: busca negócios ABERTOS of the contact, filtrando the org", async () => {
    const { db, consultas: queries } = stub({
      conversations: { data: { assigned_to_user_id: null, contact_id: "ct-1", is_group: false } },
      crm_leads: { data: [{ owner_user_id: "u-bia" }] },
      user_organizations: { data: [{ user_id: ADMIN }] },
    });
    const d = await carregarDestinatariosDaMensagem(db, "org-1", "conv-1");
    expect(d).toEqual({ tipo: "restrito", userIds: ["u-bia", ADMIN] });
    const leads = queries.find((c) => c.tabela === "crm_leads")!.filtros;
    expect(leads).toContainEqual(["eq", "organization_id", "org-1"]);
    expect(leads).toContainEqual(["eq", "contact_id", "ct-1"]);
    expect(leads).toContainEqual(["eq", "status", "open"]);
  });

  it("contact_id of the evento tem precedência about the of the conversation", async () => {
    const { db, consultas: queries } = stub({
      conversations: { data: { assigned_to_user_id: null, contact_id: "ct-conv", is_group: false } },
      crm_leads: { data: [] },
    });
    await carregarDestinatariosDaMensagem(db, "org-1", "conv-1", "ct-evento");
    expect(queries.find((c) => c.tabela === "crm_leads")!.filtros).toContainEqual(["eq", "contact_id", "ct-evento"]);
  });

  it("without atendente and without negócio with dono → all, and nem lê the admins", async () => {
    const { db, consultas: queries } = stub({
      conversations: { data: { assigned_to_user_id: null, contact_id: "ct-1", is_group: false } },
      crm_leads: { data: [{ owner_user_id: null }] },
    });
    expect(await carregarDestinatariosDaMensagem(db, "org-1", "conv-1")).toEqual({ tipo: "todos" });
    expect(queries.map((c) => c.tabela)).not.toContain("user_organizations");
  });

  it("grupo é sempre all, same with atendente", async () => {
    const { db } = stub({
      conversations: { data: { assigned_to_user_id: "u-ana", contact_id: "ct-g", is_group: true } },
    });
    expect(await carregarDestinatariosDaMensagem(db, "org-1", "conv-g")).toEqual({ tipo: "todos" });
  });

  it("conversation fora of the org → null; error of reading → lançthe", async () => {
    expect(await carregarDestinatariosDaMensagem(stub({}).db, "org-1", "conv-x")).toBeNull();
    const { db } = stub({ conversations: { data: null, error: { message: "boom" } } });
    await expect(carregarDestinatariosDaMensagem(db, "org-1", "conv-1")).rejects.toThrow("boom");
  });
});

describe("destinatariosDaMensagem — the IA and the plantãthe (regra pura)", () => {
  it("'ninguem' nãthe avisa pessoa none", () => {
    expect(usuarioRecebeAviso({ tipo: "ninguem" }, ADMIN)).toBe(false);
  });

  it("atendente of the conversation vence the IA and the plantãthe", () => {
    expect(
      destinatariosDaMensagem({
        atribuidoA: "u-ana",
        donosDeNegocioAberto: [],
        admins: [ADMIN],
        iaConduz: true,
        filaDistribuida: { dePlantao: [], gestores: ["u-gerente"] },
      }),
    ).toEqual({ tipo: "restrito", userIds: ["u-ana", ADMIN] });
  });

  it("IA conduzindo vence the dono of the negócio open → ninguém, nem the admins", () => {
    expect(
      destinatariosDaMensagem({ atribuidoA: null, donosDeNegocioAberto: ["u-bia"], admins: [ADMIN], iaConduz: true }),
    ).toEqual({ tipo: "ninguem" });
  });

  it("without responsável and the IA conduzindo → ninguém", () => {
    expect(
      destinatariosDaMensagem({ atribuidoA: null, donosDeNegocioAberto: [], admins: [], iaConduz: true }),
    ).toEqual({ tipo: "ninguem" });
  });

  it("queue distribuíof the: quem está of plantãthe; ninguém of plantãthe → gestores; nem gestores → all", () => {
    const base = { atribuidoA: null, donosDeNegocioAberto: [], admins: [] };
    expect(destinatariosDaMensagem({ ...base, filaDistribuida: { dePlantao: ["u-ana"], gestores: [ADMIN] } })).toEqual({
      tipo: "restrito",
      userIds: ["u-ana"],
    });
    expect(destinatariosDaMensagem({ ...base, filaDistribuida: { dePlantao: [], gestores: [ADMIN] } })).toEqual({
      tipo: "restrito",
      userIds: [ADMIN],
    });
    expect(destinatariosDaMensagem({ ...base, filaDistribuida: { dePlantao: [], gestores: [] } })).toEqual({
      tipo: "todos",
    });
  });
});


const SUNDAY_EARLY_MORNING = new Date("2026-10-18T06:00:00Z");
const JOURNEY_COMMERCIAL = {
  timezone: "America/Sao_Paulo",
  windows: [1, 2, 3, 4, 5].map((dow) => ({ dow, start: "09:00", end: "18:00" })),
};

const WITHOUT_OWNER = {
  assigned_to_user_id: null,
  contact_id: "ct-1",
  is_group: false,
  status: "open",
  bot_silenced_until: null,
  channel_session_id: "ch-1",
};
const AGENT_IN_ONLINE = {
  id: "ag-1",
  kind: "mcp_agent",
  is_active: true,
  paused_at: null,
  published_version_id: "v1",
  archived_at: null,
  operation_mode: "automatic",
};

const VERSION_IN_NUMBER = { id: "v1", channel_session_id: "ch-1" };

const ELIGIBLE = { organizations: { status: "active" }, contacts: { force_human: false, ai_opt_out: false }, channel_sessions: { metadata: {} } };
const MEMBERS = [
  { user_id: "u-ana", role: "agent" },
  { user_id: "u-bia", role: "agent" },
  { user_id: "u-gerente", role: "manager" },
  { user_id: ADMIN, role: "admin" },
];

const tablesRead = (queries: Array<{ tabela: string }>) => queries.map((c) => c.tabela);

describe("carregarDestinatariosDaMensagem — queue, plantãthe and IA", () => {
  it("(i) modo manual, ninguém disponível → all, without read disponibilidade", async () => {
    const { db, consultas: queries } = stub({
      conversations: { data: WITHOUT_OWNER },
      crm_leads: { data: [] },
      contacts: { data: { force_human: false, is_blocked: false } },
      ai_agents: { data: [] },
      organizations: { data: { settings: {} } },
      channel_routing_policies: { data: null },
      attendant_availability: { data: [{ user_id: "u-ana", schedule: {} }] },
    });
    expect(await carregarDestinatariosDaMensagem(db, "org-1", "conv-1")).toEqual({ tipo: "todos" });
    expect(tablesRead(queries)).not.toContain("attendant_availability");
  });

  it("(ii-the) rodízio: só quem está of plantãthe (is_available + without jornada)", async () => {
    const { db, consultas: queries } = stub({
      conversations: { data: WITHOUT_OWNER },
      crm_leads: { data: [] },
      ai_agents: { data: [] },
      organizations: { data: { settings: { routing: { mode: "round_robin" } } } },
      channel_routing_policies: { data: null },
      attendant_availability: { data: [{ user_id: "u-ana", schedule: {} }] },
      user_organizations: { data: MEMBERS },
    });
    expect(await carregarDestinatariosDaMensagem(db, "org-1", "conv-1")).toEqual({ tipo: "restrito", userIds: ["u-ana"] });
    const availability = queries.find((c) => c.tabela === "attendant_availability")!.filtros;
    expect(availability).toContainEqual(["eq", "organization_id", "org-1"]);
    expect(availability).toContainEqual(["eq", "is_available", true]);
    const members = queries.find((c) => c.tabela === "user_organizations")!.filtros;
    expect(members).toContainEqual(["eq", "organization_id", "org-1"]);
    expect(members).toContainEqual(["is", "revoked_at", null]);
  });

  it("(ii-b) rodízio, disponível mas fora of the jornada → gestores; viewer of plantãthe nãthe enters", async () => {
    const { db } = stub({
      conversations: { data: WITHOUT_OWNER },
      crm_leads: { data: [] },
      ai_agents: { data: [] },
      organizations: { data: { settings: { routing: { mode: "round_robin" } } } },
      channel_routing_policies: { data: null },
      attendant_availability: {
        data: [
          { user_id: "u-ana", schedule: JOURNEY_COMMERCIAL },
          { user_id: "u-viewer", schedule: {} },
        ],
      },
      user_organizations: { data: MEMBERS },
    });
    expect(await carregarDestinatariosDaMensagem(db, "org-1", "conv-1", null, SUNDAY_EARLY_MORNING)).toEqual({
      tipo: "restrito",
      userIds: ["u-gerente", ADMIN],
    });
  });

  it("(ii-c) the regra of the NÚMERO vence the of the organizaçãthe, nos dois sentidos", async () => {
    const withChannel = (orgMode: string, channel: string) =>
      stub({
        conversations: { data: WITHOUT_OWNER },
        crm_leads: { data: [] },
        ai_agents: { data: [] },
        organizations: { data: { settings: { routing: { mode: orgMode } } } },
        channel_routing_policies: { data: { id: "pol-1", distribution_mode: channel, default_assignee_user_id: null } },
        channel_routing_responsibles: { data: [{ user_id: "u-ana" }] },
        attendant_availability: { data: [{ user_id: "u-ana", schedule: {} }] },
        user_organizations: { data: MEMBERS },
      }).db;
    expect(await carregarDestinatariosDaMensagem(withChannel("manual", "load"), "org-1", "conv-1")).toEqual({
      tipo: "restrito",
      userIds: ["u-ana"],
    });
    expect(await carregarDestinatariosDaMensagem(withChannel("round_robin", "manual"), "org-1", "conv-1")).toEqual({
      tipo: "todos",
    });
  });

  it("(ii-d) channel with responsáveis: of plantãthe fora of the lista of the channel nãthe conta", async () => {
    const { db, consultas: queries } = stub({
      conversations: { data: WITHOUT_OWNER },
      crm_leads: { data: [] },
      ai_agents: { data: [] },
      organizations: { data: { settings: { routing: { mode: "round_robin" } } } },
      channel_routing_policies: { data: { id: "pol-1", distribution_mode: null, default_assignee_user_id: null } },
      channel_routing_responsibles: { data: [{ user_id: "u-bia" }] },
      attendant_availability: { data: [{ user_id: "u-ana", schedule: {} }] },
      user_organizations: { data: MEMBERS },
    });
    expect(await carregarDestinatariosDaMensagem(db, "org-1", "conv-1")).toEqual({
      tipo: "restrito",
      userIds: ["u-gerente", ADMIN],
    });

    for (const t of ["channel_routing_policies", "channel_routing_responsibles"]) {
      const read = queries.filter((c) => c.tabela === t);
      expect(read.length).toBeGreaterThan(0);
      expect(read.every((c) => c.filtros.some((f) => f[1] === "organization_id" && f[2] === "org-1"))).toBe(true);
    }
  });

  it("(iii-the) without responsável, IA in the ar and conversation without trava → ninguém", async () => {
    const { db, consultas: queries } = stub({
      conversations: { data: { ...WITHOUT_OWNER, ...ELIGIBLE, status: "ai_handling" } },
      crm_leads: { data: [] },
      contacts: { data: { force_human: false, is_blocked: false } },
      ai_agents: { data: [AGENT_IN_ONLINE] },
      ai_agent_versions: { data: [VERSION_IN_NUMBER] },
    });
    expect(await carregarDestinatariosDaMensagem(db, "org-1", "conv-1")).toEqual({ tipo: "ninguem" });
    const contact = queries.find((c) => c.tabela === "contacts")!.filtros;
    expect(contact).toContainEqual(["eq", "id", "ct-1"]);
    expect(contact).toContainEqual(["eq", "organization_id", "org-1"]);
    expect(tablesRead(queries)).not.toContain("attendant_availability");
  });

  it.each([
    ["agente pausado", { ai_agents: { data: [{ ...AGENT_IN_ONLINE, paused_at: "2026-10-01T00:00:00Z" }] } }],
    ["depois da passagem (silêncio durável)", { conversations: { data: { ...WITHOUT_OWNER, bot_silenced_until: "infinity" } } }],
    ["leitura dos agentes falhou", { ai_agents: { data: null, error: { message: "fora" } } }],
    ["contato travado em humano", { contacts: { data: { force_human: true, is_blocked: false } } }],
  ])("(iii) %s → regra da fila (todos no manual)", async (_case, change) => {
    const { db } = stub({
      conversations: { data: WITHOUT_OWNER },
      crm_leads: { data: [] },
      contacts: { data: { force_human: false, is_blocked: false } },
      ai_agents: { data: [AGENT_IN_ONLINE] },
      organizations: { data: { settings: {} } },
      ...change,
    });
    expect(await carregarDestinatariosDaMensagem(db, "org-1", "conv-1")).toEqual({ tipo: "todos" });
  });

  const AI_IN_ONLINE = {
    conversations: { data: { ...WITHOUT_OWNER, ...ELIGIBLE } },
    crm_leads: { data: [] },
    contacts: { data: { force_human: false, is_blocked: false } },
    ai_agents: { data: [AGENT_IN_ONLINE] },
    ai_agent_versions: { data: [VERSION_IN_NUMBER] },
    organizations: { data: { settings: {} } },
  };

  it("(iii-b) controle: the same cenário with the versãthe in the número of the conversation → ninguém", async () => {
    expect(await carregarDestinatariosDaMensagem(stub(AI_IN_ONLINE).db, "org-1", "conv-1")).toEqual({ tipo: "ninguem" });
  });

  it("(iii-c) roteador ativo in the número with membro publicado → ninguém; filtros of the org nas leituras", async () => {
    const { db, consultas: queries } = stub({
      ...AI_IN_ONLINE,
      ai_agent_versions: { data: [{ id: "v1", channel_session_id: "ch-outro" }] },
      ai_routers: { data: [{ id: "r-1", fallback_agent_id: null }] },
      ai_router_members: { data: [{ agent_id: "ag-1" }] },
    });
    expect(await carregarDestinatariosDaMensagem(db, "org-1", "conv-1")).toEqual({ tipo: "ninguem" });
    for (const t of ["ai_agents", "ai_agent_versions", "ai_routers", "ai_router_members"]) {
      expect(queries.filter((c) => c.tabela === t).every((c) => c.filtros.some((f) => f[1] === "organization_id" && f[2] === "org-1"))).toBe(true);
    }
    expect(queries.find((c) => c.tabela === "ai_routers")!.filtros).toContainEqual(["eq", "channel_session_id", "ch-1"]);
  });

  it.each([
    ["agente publicado em OUTRO número, sem roteador no desta", { ai_agent_versions: { data: [{ id: "v1", channel_session_id: "ch-outro" }] }, ai_routers: { data: [] } }],
    ["roteador do número sem membro que execute", { ai_agent_versions: { data: [{ id: "v1", channel_session_id: "ch-outro" }] }, ai_routers: { data: [{ id: "r-1", fallback_agent_id: "ag-pausado" }] }, ai_router_members: { data: [] } }],
    ["versão apontada não está publicada", { ai_agent_versions: { data: [] } }],
    ["agente no modo assistido (o rascunho espera uma pessoa)", { ai_agents: { data: [{ ...AGENT_IN_ONLINE, operation_mode: "assisted" }] } }],
    ["conversa sem número", { conversations: { data: { ...WITHOUT_OWNER, ...ELIGIBLE, channel_session_id: null } } }],
    ["contato marcado para sempre atendimento humano", { conversations: { data: { ...WITHOUT_OWNER, ...ELIGIBLE, contacts: { force_human: false, ai_opt_out: true } } } }],
    ["canal com acesso restrito e contato não autorizado", { conversations: { data: { ...WITHOUT_OWNER, ...ELIGIBLE, channel_sessions: { metadata: { ai_gate: "allowlist" } } } } }],
  ])("(iii-d) %s → regra da fila, nunca ninguém", async (_case, change) => {
    expect(await carregarDestinatariosDaMensagem(stub({ ...AI_IN_ONLINE, ...change }).db, "org-1", "conv-1")).toEqual({
      tipo: "todos",
    });
  });

  it("(iv-the) conversation atribuíof the: responsável + admins, without read agentes nem plantãthe", async () => {
    const { db, consultas: queries } = stub({
      conversations: { data: { ...WITHOUT_OWNER, assigned_to_user_id: "u-ana" } },
      ai_agents: { data: [AGENT_IN_ONLINE] },
      user_organizations: { data: [{ user_id: ADMIN }] },
    });
    expect(await carregarDestinatariosDaMensagem(db, "org-1", "conv-1")).toEqual({
      tipo: "restrito",
      userIds: ["u-ana", ADMIN],
    });
    expect(tablesRead(queries)).toEqual(["conversations", "user_organizations"]);
  });

  it("(iv-b) dono of negócio open and the IA atendendo → ninguém, without read the negócio nem the admins", async () => {
    const { db, consultas: queries } = stub({
      ...AI_IN_ONLINE,
      crm_leads: { data: [{ owner_user_id: "u-bia" }] },
      user_organizations: { data: [{ user_id: ADMIN }] },
    });
    expect(await carregarDestinatariosDaMensagem(db, "org-1", "conv-1")).toEqual({ tipo: "ninguem" });
    expect(tablesRead(queries)).not.toContain("crm_leads");
    expect(tablesRead(queries)).not.toContain("user_organizations");
  });

  it("(iv-c) controle: dono of negócio open after of the passagem (IA calada) → dono + admins", async () => {
    const { db } = stub({
      ...AI_IN_ONLINE,
      conversations: { data: { ...WITHOUT_OWNER, ...ELIGIBLE, bot_silenced_until: "infinity" } },
      crm_leads: { data: [{ owner_user_id: "u-bia" }] },
      user_organizations: { data: [{ user_id: ADMIN }] },
    });
    expect(await carregarDestinatariosDaMensagem(db, "org-1", "conv-1")).toEqual({
      tipo: "restrito",
      userIds: ["u-bia", ADMIN],
    });
  });

  describe("the filtro of palavras of the versãwhat executa (#3353)", () => {
    const WITH_FILTER = {
      ...AI_IN_ONLINE,
      ai_agent_versions: {
        data: [{ ...VERSION_IN_NUMBER, trigger_config: { filters: { keyword_regex: "orçamento|preço" } } }],
      },
    };

    const lastInbound = (body: string | null) => (filters: Filter[]) =>
      filters.some((f) => f[1] === "direction" && f[2] === "inbound")
        ? { data: { body: body } }
        : { data: null };
    const anchored = (body: string | null, responseAnchor: Response) => (filters: Filter[]) =>
      filters.some((f) => f[1] === "direction" && f[2] === "inbound")
        ? { data: { body: body } }
        : responseAnchor;

    it.each([
      ["'sim' no meio da conversa", "sim"],
      ["'oi, bom dia' na entrada", "oi, bom dia"],
    ])("(cenario A) mensagem SEM a palavra (%s): o turno pula, então a equipe é avisada", async (_case, body) => {
      const { db, consultas: queries } = stub({ ...WITH_FILTER, messages: lastInbound(body) });
      expect(await carregarDestinatariosDaMensagem(db, "org-1", "conv-1")).toEqual({ tipo: "todos" });
      const message = queries.find((c) => c.tabela === "messages")!.filtros;
      expect(message).toContainEqual(["eq", "organization_id", "org-1"]);
      expect(message).toContainEqual(["eq", "conversation_id", "conv-1"]);
      expect(message).toContainEqual(["eq", "direction", "inbound"]);
      expect(message).toContainEqual(["order", "sent_at", { ascending: false }]);
      expect(message).toContainEqual(["limit", "", 1]);
    });

    it("(cenario B) controle — message with the palavra → ninguém (the IA atende)", async () => {
      const { db } = stub({ ...WITH_FILTER, messages: lastInbound("quero um orçamento") });
      expect(await carregarDestinatariosDaMensagem(db, "org-1", "conv-1")).toEqual({ tipo: "ninguem" });
    });

    it("(controle) without filtro preenchido the message nem é lida", async () => {
      const { db, consultas: queries } = stub({ ...AI_IN_ONLINE, messages: lastInbound("sim") });
      expect(await carregarDestinatariosDaMensagem(db, "org-1", "conv-1")).toEqual({ tipo: "ninguem" });
      expect(tablesRead(queries)).not.toContain("messages");
    });

    it("(cenario the) reading of the message falhou → regra of the queue, NEVER ninguém", async () => {
      const { db } = stub({ ...WITH_FILTER, messages: { data: null, error: { message: "fora" } } });
      expect(await carregarDestinatariosDaMensagem(db, "org-1", "conv-1")).toEqual({ tipo: "todos" });
    });

    it("(cenario the) áudio still without transcriçãthe (corpo nulo): the turno vai julgar the transcriçãthe, entãthe avisa", async () => {
      const { db } = stub({ ...WITH_FILTER, messages: lastInbound(null) });
      expect(await carregarDestinatariosDaMensagem(db, "org-1", "conv-1")).toEqual({ tipo: "todos" });
    });

    it("(cenario C) agent já respondeu in the atendimento → ninguém: the aviso nãthe dispara junto with the resposta of the IA", async () => {
      const { db, consultas: queries } = stub({
        ...WITH_FILTER,
        messages: anchored("sim", { data: { id: "m-out-1" } }),
      });
      expect(await carregarDestinatariosDaMensagem(db, "org-1", "conv-1")).toEqual({ tipo: "ninguem" });
      const anchor = queries.filter((c) => c.tabela === "messages").at(-1)!.filtros;
      expect(anchor).toContainEqual(["eq", "direction", "outbound"]);
      expect(anchor).toContainEqual(["eq", "sent_via", "ai"]);
      expect(anchor).toContainEqual(["eq", "metadata->>ai_actor_id", "ag-1"]);
      expect(anchor).toContainEqual(["neq", "status", "failed"]);
    });

    it("(cenario C) the âncora respeita the fronteira of the atendimento (#3240)", async () => {
      const { db, consultas: queries } = stub({
        ...WITH_FILTER,
        conversations: { data: { ...WITHOUT_OWNER, ...ELIGIBLE, service_started_at: "2026-10-25T00:00:00Z" } },
        messages: lastInbound("sim"),
      });
      expect(await carregarDestinatariosDaMensagem(db, "org-1", "conv-1")).toEqual({ tipo: "todos" });
      const anchor = queries.filter((c) => c.tabela === "messages").at(-1)!.filtros;
      expect(anchor).toContainEqual(["gte", "sent_at", "2026-10-25T00:00:00Z"]);
    });

    it("(cenario the) reading of the âncora falhou → nãthe inventa engajamento, the equipe é avisada", async () => {
      const { db } = stub({
        ...WITH_FILTER,
        messages: anchored("sim", { data: null, error: { message: "fora" } }),
      });
      expect(await carregarDestinatariosDaMensagem(db, "org-1", "conv-1")).toEqual({ tipo: "todos" });
    });

    it("(cenario C) decisãthe determinística and without efeito colateral: mesma message, same destino", async () => {
      const { db, consultas: queries } = stub({ ...WITH_FILTER, messages: lastInbound("sim") });
      const first = await carregarDestinatariosDaMensagem(db, "org-1", "conv-1");
      const second = await carregarDestinatariosDaMensagem(db, "org-1", "conv-1");
      expect(first).toEqual({ tipo: "todos" });
      expect(second).toEqual(first);

      expect(queries.every((c) => !["event_log", "agent_inbox_items"].includes(c.tabela))).toBe(true);
    });

    it("(controle) conversation with responsável: the filtro preenchido nãthe muda the regra 1, and nem the message é lida", async () => {
      const { db, consultas: queries } = stub({
        ...WITH_FILTER,
        conversations: { data: { ...WITHOUT_OWNER, assigned_to_user_id: "u-ana" } },
        user_organizations: { data: [{ user_id: ADMIN }] },
      });
      expect(await carregarDestinatariosDaMensagem(db, "org-1", "conv-1")).toEqual({
        tipo: "restrito",
        userIds: ["u-ana", ADMIN],
      });
      expect(tablesRead(queries)).not.toContain("messages");
    });
  });
});
