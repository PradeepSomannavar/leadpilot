import { beforeAll, beforeEach, describe, expect, it, vi } from "vitest";

import type { EntradaDaRecuperacao, EntradaDeMensagem } from "@/lib/channels/pos-entrada";
import { contactMayBeProspected } from "@/lib/prospecting/guard";
import { recusouMarketing } from "@/lib/campanhas/elegibilidade";
import { ORIGEM_ADIAMENTO_DA_PROSPECCAO } from "@/lib/tarefas/vocabulario-de-origem";

const audit = vi.fn(async (..._a: unknown[]) => {});
const closesRequest = vi.fn(async (..._a: unknown[]) => ({ lead: {}, jaEstava: false }) as never);
const ensureLeadOfConversation = vi.fn(async () => ({ criado: false, motivo: "ja_existe" }) as never);

vi.mock("@/lib/audit", () => ({ audit: (...a: unknown[]) => audit(...a) }));
vi.mock("@/lib/leads/encerramento", () => ({
  encerraDemanda: (...a: unknown[]) => closesRequest(...a),
}));
vi.mock("@/lib/leads/nascimento-do-lead", () => ({
  garantirLeadDaConversa: () => ensureLeadOfConversation(),
}));
vi.mock("@/lib/logger", () => ({ logger: { info: vi.fn(), warn: vi.fn(), error: vi.fn() } }));

const createTaskInternal = vi.fn(async (..._a: unknown[]) => ({ ok: true, tarefa_id: "tarefa-1", assigned_to: "vendedor-1" }));
vi.mock("@/lib/tarefas/criar-tarefa", () => ({
  criarTarefaInterna: (...a: unknown[]) => createTaskInternal(...a),
}));

const queriesOfPort: Array<{ sql: string; parametros: readonly unknown[] }> = [];
vi.mock("@/lib/db", async (original) => ({
  ...(await original<Record<string, unknown>>()),
  portaDaAplicacao: () => ({
    query: async () => [],
    queryOne: async (sql: string, parameters: readonly unknown[] = []) => {
      queriesOfPort.push({ sql, parametros: parameters });
      if (sql.includes("user_organizations")) return scene.responsavel ? { user_id: scene.responsavel } : null;
      if (sql.includes("crm_tasks")) return scene.tarefaAberta ? { id: "tarefa-aberta" } : null;
      if (sql.includes("organizations")) return { locale: "pt-BR" };
      return null;
    },
  }),
}));
vi.mock("@/lib/dev/kick-local-pipeline", () => ({
  acelerarFollowupDoInbound: vi.fn(async () => {}),
  drenarEventosDoInbound: vi.fn(async () => {}),
  acelerarPipelineDeEventos: vi.fn(async () => {}),
  kickLocalPipeline: vi.fn(async () => {}),
}));

interface Scene {
  metadataDaConversa: Record<string, unknown> | null;
  consent: Record<string, unknown>;
  leadsDaProspeccao: Array<{ id: string; pipeline_id: string }>;
  settingsDoFunil: Record<string, unknown>;

  abordagens: Array<{ attempted_at: string }>;
  erroNaAbordagem: boolean;
  responsavel: string | null;
  tarefaAberta: boolean;

  inscricoes: Array<{ id: string; status: string; current_node_id: null; conversation_id: string }>;
}

let scene: Scene;
let updatesOfContact: Array<Record<string, unknown>>;
let filtersOfLeads: Array<[string, unknown]>;

let tablesUpdated: string[];
let filtersApproach: Array<[string, unknown]>;

let enrollmentsClosed: string[];

let readingsOfConversation: Array<Array<[string, unknown]>>;


function query(table: string) {
  let patch: Record<string, unknown> | null = null;
  let idFiltered: unknown = null;
  let list = false;
  const answer = (): { data: unknown; error: null } => {
    if (patch) {
      tablesUpdated.push(table);
      if (table === "followup_enrollments") {
        enrollmentsClosed.push(String(idFiltered));
        return { data: [{ id: idFiltered }], error: null };
      }
      if (table === "contacts") {
        updatesOfContact.push(patch);
        if (patch.consent) scene.consent = patch.consent as Record<string, unknown>;

        return { data: [{ id: "contato-1" }], error: null };
      }
      return { data: null, error: null };
    }


    if (table === "conversations" && list)
      return { data: [{ id: "conversa-atendimento", metadata: { origem: "inbox" } }], error: null };
    if (table === "conversations") return { data: { metadata: scene.metadataDaConversa }, error: null };
    if (table === "contacts")
      return { data: { id: "contato-1", consent: scene.consent, is_anonymized: false }, error: null };
    if (table === "crm_leads") return { data: scene.leadsDaProspeccao, error: null };
    if (table === "prospecting_candidates")
      return scene.erroNaAbordagem
        ? ({ data: null, error: { message: "falhou" } } as never)
        : { data: scene.abordagens, error: null };
    if (table === "followup_enrollments")
      return { data: scene.inscricoes, error: null };
    if (table === "crm_pipelines")
      return { data: [{ id: "funil-prospeccao", settings: scene.settingsDoFunil }], error: null };
    return { data: null, error: null };
  };
  const q: Record<string, unknown> = {};
  const encadeia = () => q;
  const filtersOfConversation: Array<[string, unknown]> = [];
  if (table === "conversations") readingsOfConversation.push(filtersOfConversation);
  for (const m of ["select", "eq", "is", "in", "order", "limit", "neq", "gte", "lte", "not"]) {
    q[m] = (...args: unknown[]) => {
      if (table === "crm_leads" && m === "eq") filtersOfLeads.push([args[0] as string, args[1]]);
      if (table === "conversations" && (m === "eq" || m === "in"))
        filtersOfConversation.push([m === "in" ? `${String(args[0])}:in` : (args[0] as string), args[1]]);
      if (table === "prospecting_candidates" && m === "eq") filtersApproach.push([args[0] as string, args[1]]);
      if (m === "eq" && args[0] === "id") idFiltered = args[1];
      if (m === "in" && args[0] === "id") list = true;
      return encadeia();
    };
  }
  q.update = (p: Record<string, unknown>) => {
    patch = p;
    return q;
  };

  q.insert = () => q;
  q.maybeSingle = async () => answer();
  q.single = async () => answer();
  q.then = (resolve: (v: unknown) => void) => Promise.resolve(answer()).then(resolve);
  return q;
}

const admin = {
  from: (table: string) => query(table),
  rpc: async () => ({ data: null, error: null }),
} as never;

const ENTRY: EntradaDeMensagem = {
  organizationId: "org-1",
  contactId: "contato-1",
  conversationId: "conversa-1",
  messageId: "msg-1",
  channelSessionId: "sessao-1",
  texto: "Não tenho interesse, obrigado.",
  nomeDoContato: "Oficina do Zé",
  requestId: "req-1",
  origem: "canal_de_teste",
};

async function run(over: Partial<EntradaDeMensagem> = {}) {
  const { aplicarEfeitosPosEntrada: applyEffectsPostEntry } = await import("@/lib/channels/pos-entrada");
  await applyEffectsPostEntry(admin, { ...ENTRY, ...over });
}

const DAY = 24 * 60 * 60 * 1000;

const CONTACT_OF_STORES = {
  is_anonymized: false,
  source: "prospecting",
} as const;


beforeAll(async () => {
  await import("@/lib/channels/pos-entrada");
}, 120_000);

beforeEach(() => {
  scene = {
    metadataDaConversa: { prospecting_campaign_id: "campanha-1" },


    consent: { legitimate_interest: { ref: "LIA-2026-01" } },
    leadsDaProspeccao: [{ id: "lead-prospeccao", pipeline_id: "funil-prospeccao" }],
    settingsDoFunil: { lost_reasons: ["Price", { label: "Not interested" }] },
    abordagens: [{ attempted_at: new Date(Date.now() - 2 * DAY).toISOString() }],
    erroNaAbordagem: false,
    responsavel: "vendedor-1",
    tarefaAberta: false,
    inscricoes: [
      { id: "inscricao-prospeccao", status: "active", current_node_id: null, conversation_id: "conversa-1" },
      { id: "inscricao-atendimento", status: "active", current_node_id: null, conversation_id: "conversa-atendimento" },
    ],
  };
  enrollmentsClosed = [];
  updatesOfContact = [];
  tablesUpdated = [];
  filtersApproach = [];
  queriesOfPort.length = 0;
  createTaskInternal.mockClear();
  filtersOfLeads = [];
  readingsOfConversation = [];
  audit.mockClear();
  closesRequest.mockClear();
});

describe("in the prospecting conversation", () => {
  it("the phrase records the marketing refusal, and prospecting and campaigns begin to refuse contact", async () => {
    expect(
      contactMayBeProspected({ ...CONTACT_OF_STORES, consent: scene.consent }),
      "controle: antes da frase, a guarda deixava abordar",
    ).toBe(true);

    await run();

    const marketing = scene.consent.marketing as Record<string, unknown>;
    expect(marketing).toMatchObject({ granted: false, motivo: "sem_interesse", origem: "conversa_de_prospeccao" });
    expect(typeof marketing.declined_at).toBe("string");
    expect(scene.consent.legitimate_interest, "a recusa apagou outra finalidade").toEqual({ ref: "LIA-2026-01" });
    expect(contactMayBeProspected({ ...CONTACT_OF_STORES, consent: scene.consent })).toBe(false);
    expect(recusouMarketing(scene.consent)).toBe(true);
  });

  it("audit lgpd.consent_changed without message text", async () => {
    await run();
    const rows = audit.mock.calls.map((c) => c[0] as Record<string, unknown>);
    const consent = rows.find((l) => l.action === "lgpd.consent_changed");
    expect(consent).toMatchObject({
      organizationId: "org-1",
      resourceType: "contact",
      resourceId: "contato-1",
      metadata: expect.objectContaining({
        finalidade: "marketing",
        consentimento: "recusado",
        motivo: "sem_interesse",
        origem: "conversa_de_prospeccao",
        prospecting_campaign_id: "campanha-1",
      }),
    });
    expect(JSON.stringify(consent)).not.toContain("obrigado");
  });

  it("closes the open prospecting deal as lost, with the funnel label", async () => {
    await run();
    expect(filtersOfLeads).toEqual(
      expect.arrayContaining([
        ["organization_id", "org-1"],
        ["contact_id", "contato-1"],
        ["source", "prospecting"],
        ["status", "open"],
      ]),
    );
    expect(closesRequest).toHaveBeenCalledTimes(1);
    expect(closesRequest.mock.calls[0]?.[2]).toMatchObject({
      leadId: "lead-prospeccao",
      desfecho: "lost",
      motivo: "Not interested",
    });
  });

  it("without a label in the funnel, the deal closes as 'other' — the bank would refuse text outside the vocabulary", async () => {
    scene.settingsDoFunil = { lost_reasons: ["Price"] };
    await run();
    expect(closesRequest.mock.calls[0]?.[2]).toMatchObject({ motivo: "other" });
  });

  it("DO NOT touch is_blocked: the contact can still chat with the team", async () => {
    await run();
    expect(updatesOfContact.length).toBeGreaterThan(0);
    for (const u of updatesOfContact) expect(u).not.toHaveProperty("is_blocked");
  });

  it("a second sentence does not rewrite or audit again (idempotent)", async () => {
    await run();
    const refusal = scene.consent.marketing;
    audit.mockClear();
    updatesOfContact = [];
    await run({ texto: "já falei, não temos interesse" });
    expect(scene.consent.marketing).toEqual(refusal);
    expect(updatesOfContact).toEqual([]);
    expect(audit.mock.calls.some((c) => (c[0] as { action?: string }).action === "lgpd.consent_changed")).toBe(
      false,
    );
  });

  it("every reading of the conversation leads to the organization's name and the conversation id", async () => {
    await run();
    expect(readingsOfConversation.length).toBeGreaterThan(0);
    for (const filters of readingsOfConversation) {
      expect(filters).toContainEqual(["organization_id", "org-1"]);


      if (!filters.some(([field]) => field === "id:in")) expect(filters).toContainEqual(["id", "conversa-1"]);
    }
  });

  it("phrase of customer choosing does not record or close the deal", async () => {
    await run({ texto: "Não tenho interesse no plano mensal, quero o anual" });
    expect(scene.consent.marketing).toBeUndefined();
    expect(closesRequest).not.toHaveBeenCalled();
  });

  it("the common message does not record anything", async () => {
    await run({ texto: "Oi! Qual o horário de vocês?" });
    expect(scene.consent.marketing).toBeUndefined();
    expect(closesRequest).not.toHaveBeenCalled();
  });
});

describe("outside of the prospecting conversation", () => {
  it.each([
    ["conversa sem metadata", null],
    ["conversa de atendimento comum", { origem: "inbox" }],
  ])("%s: the same sentence does NOT record a refusal or close a deal", async (label, metadata) => {
    scene.metadataDaConversa = metadata;
    await run();
    expect(scene.consent.marketing).toBeUndefined();
    expect(updatesOfContact).toEqual([]);
    expect(closesRequest).not.toHaveBeenCalled();
    expect(audit.mock.calls.some((c) => (c[0] as { action?: string }).action === "lgpd.consent_changed")).toBe(
      false,
    );
  });
});

const PHRASES_OF_NICHO = [
  "Não tenho interesse nesse horário, tem às 15h?",
  "não tenho interesse em fazer o clareamento agora, só a limpeza",
  "Não tenho interesse no plano odontológico",
  "não me interessa a consulta online, prefiro presencial",
  "Não tenho interesse nesse apartamento, tem outro de dois quartos?",
  "não tenho interesse em casa, só apartamento",
  "Não tenho interesse na região norte",
] as const;

describe("niche control phrases (clinic, real estate)", () => {
  it.each([
    ["clínica", "Não tenho interesse."],
    ["imobiliária", "não tenho interesse, obrigado"],
    ...PHRASES_OF_NICHO.map((f) => ["nicho", f] as [string, string]),
  ])("%s, customer service conversation: %s — nothing is recorded", async (nicho, text) => {
    scene.metadataDaConversa = { origem: "inbox" };
    await run({ texto: text });
    expect(updatesOfContact).toEqual([]);
    expect(closesRequest).not.toHaveBeenCalled();
  });

  it.each(PHRASES_OF_NICHO.map((f) => [f]))(
    "Not even in the prospecting conversation does choice turn into refusal: %s",
    async (text) => {
      await run({ texto: text });
      expect(scene.consent.marketing).toBeUndefined();
      expect(updatesOfContact).toEqual([]);
      expect(closesRequest).not.toHaveBeenCalled();
    },
  );
});

describe("STOP remains another rule", () => {
  it("'stop receiving' blocks it in the usual way, and 'no interest' doesn't go over it", async () => {
    await run({ texto: "não tenho interesse, quero parar de receber mensagens" });
    expect(updatesOfContact.some((u) => u.is_blocked === true)).toBe(true);
    expect(scene.consent.marketing).toBeUndefined();
  });
});

describe("the message recovered from a crash (applyEfeitosDaRecuperacao)", () => {
  async function recover(over: Partial<EntradaDaRecuperacao> = {}) {
    const { aplicarEfeitosDaRecuperacao: applyEffectsOfRecovery } = await import("@/lib/channels/pos-entrada");
    await applyEffectsOfRecovery(admin, {
      ...ENTRY,
      enviadaEm: "2026-11-14T10:00:00.000Z",
      previa: ENTRY.texto ?? "",
      ...over,
    });
  }

  it("the same sentence, reprocessed by recovery, records the refusal", async () => {
    await recover();
    expect(scene.consent.marketing).toMatchObject({ granted: false, motivo: "sem_interesse" });
    expect(contactMayBeProspected({ ...CONTACT_OF_STORES, consent: scene.consent })).toBe(false);
  });

  it("STOP already treated (optOutJaTratado): nothing is recorded by 'no interest'", async () => {
    await recover({ texto: "não tenho interesse, quero parar de receber mensagens", optOutJaTratado: true });
    expect(scene.consent.marketing).toBeUndefined();
    expect(updatesOfContact).toEqual([]);
  });
});

describe("1A · the phrase only counts within the prospecting window", () => {
  function nothingHappened() {
    expect(scene.consent.marketing, "gravou recusa fora da janela").toBeUndefined();
    expect(updatesOfContact).toEqual([]);
    expect(closesRequest).not.toHaveBeenCalled();
    expect(tablesUpdated, "encerrou acompanhamento fora da janela").not.toContain("followup_enrollments");
    expect(createTaskInternal).not.toHaveBeenCalled();
  }

  it("no business open, approach 10 days ago: still a response to prospecting and records", async () => {
    scene.leadsDaProspeccao = [];
    scene.abordagens = [{ attempted_at: new Date(Date.now() - 10 * DAY).toISOString() }];
    await run();
    expect(scene.consent.marketing).toMatchObject({ granted: false, motivo: "sem_interesse" });
  });

  it("With an open prospecting business, the old approach doesn't matter: record", async () => {
    scene.abordagens = [{ attempted_at: new Date(Date.now() - 200 * DAY).toISOString() }];
    await run();
    expect(scene.consent.marketing).toMatchObject({ granted: false, motivo: "sem_interesse" });
    expect(tablesUpdated).toContain("followup_enrollments");
  });

  it.each([
    ["cliente antigo, abordado há 6 meses, sem negócio aberto", "Não tenho interesse, obrigado.", 180],
    ["31 dias depois da última abordagem", "Não tenho interesse.", 31],
    ["clínica: paciente antigo", "não tenho interesse, já tenho dentista", 120],
    ["imobiliária: cliente que já comprou", "Não temos interesse, já fechamos com outra imobiliária", 90],
    ["adiamento fora da janela também não cria tarefa", "Não tenho interesse agora, me chama mês que vem", 60],
  ])("%s: normal conversation — nothing recorded, nothing closed", async (label, text, days) => {
    scene.leadsDaProspeccao = [];
    scene.abordagens = [{ attempted_at: new Date(Date.now() - days * DAY).toISOString() }];
    await run({ texto: text });
    nothingHappened();
  });

  it("without open business and without registered approach: nothing is recorded", async () => {
    scene.leadsDaProspeccao = [];
    scene.abordagens = [];
    await run();
    nothingHappened();
  });

  it("read approach failed: nothing is written (err on the side of no write)", async () => {
    scene.leadsDaProspeccao = [];
    scene.erroNaAbordagem = true;
    await run();
    nothingHappened();
  });

  it("reading the approach leads to about the organization and the contact", async () => {
    await run();
    expect(filtersApproach).toEqual(
      expect.arrayContaining([
        ["organization_id", "org-1"],
        ["contact_id", "contato-1"],
      ]),
    );
  });
});


describe("2A · postponement becomes a task, not Lost", () => {
  it.each([
    ["Não tenho interesse agora, me chama mês que vem", 30],
    ["não estou interessado agora, talvez mais pra frente", 30],
    ["Agora não, me chama mês que vem", 30],
    ["Por enquanto não tenho interesse, talvez depois das férias", 30],
    ["No momento não estamos interessados, me procura no ano que vem", 30],
    ["Não tenho interesse no momento, me chama semana que vem", 7],
  ])("%s: does not record refusal, does not close the deal, creates the salesperson's task", async (text, deadline) => {
    await run({ texto: text });
    expect(scene.consent.marketing, "adiamento gravou recusa").toBeUndefined();
    expect(contactMayBeProspected({ ...CONTACT_OF_STORES, consent: scene.consent })).toBe(true);
    expect(recusouMarketing(scene.consent)).toBe(false);
    expect(closesRequest, "adiamento mandou o negócio para Perdido").not.toHaveBeenCalled();
    expect(createTaskInternal).toHaveBeenCalledTimes(1);
    expect(createTaskInternal.mock.calls[0]?.[1]).toMatchObject({
      organizationId: "org-1",
      contactId: "contato-1",
      leadId: "lead-prospeccao",
      atribuirA: { usuario_id: "vendedor-1" },
      origem: ORIGEM_ADIAMENTO_DA_PROSPECCAO,
      venceEmDias: deadline,
    });
  });

  it("the person in charge leaves the right organization, with the business owner as the first candidate", async () => {
    scene.leadsDaProspeccao = [{ id: "lead-prospeccao", pipeline_id: "funil-prospeccao", owner_user_id: "dono-do-lead" } as never];
    await run({ texto: "Não tenho interesse agora, me chama mês que vem" });
    const responsible = queriesOfPort.find((c) => c.sql.includes("user_organizations"));
    expect(responsible?.parametros.slice(0, 3)).toEqual(["org-1", "contato-1", "dono-do-lead"]);
  });

  it("closes the AUTOMATIC follow-up of prospecting and keeps the business open; the customer service is", async () => {
    await run({ texto: "Não tenho interesse agora, me chama mês que vem" });
    expect(enrollmentsClosed, "o toque automático continuaria saindo").toContain("inscricao-prospeccao");
    expect(enrollmentsClosed, "encerrou acompanhamento de atendimento").not.toContain("inscricao-atendimento");
    expect(closesRequest, "adiamento mandou o negócio para Perdido").not.toHaveBeenCalled();
    expect(recusouMarketing(scene.consent)).toBe(false);
  });

  it("with an open task for the same salesperson, does not create another", async () => {
    scene.tarefaAberta = true;
    await run({ texto: "Não tenho interesse agora, me chama mês que vem" });
    expect(createTaskInternal).not.toHaveBeenCalled();
    expect(closesRequest).not.toHaveBeenCalled();
  });

  it("'I'm not interested, now take me off the list' is STOP, not postponement", async () => {
    await run({ texto: "não tenho interesse, agora me tira da lista" });
    expect(updatesOfContact.some((u) => u.is_blocked === true)).toBe(true);
    expect(createTaskInternal).not.toHaveBeenCalled();
  });

  it("'neither now nor ever' is refusal: record and close", async () => {
    await run({ texto: "não tenho interesse, nem agora nem nunca" });
    expect(scene.consent.marketing).toMatchObject({ granted: false, motivo: "sem_interesse" });
    expect(closesRequest).toHaveBeenCalledTimes(1);
    expect(createTaskInternal).not.toHaveBeenCalled();
  });

  it("Outside of the prospecting conversation, delaying doesn't do anything either", async () => {
    scene.metadataDaConversa = { origem: "inbox" };
    await run({ texto: "Não tenho interesse agora, me chama mês que vem" });
    expect(createTaskInternal).not.toHaveBeenCalled();
    expect(updatesOfContact).toEqual([]);
  });
});
