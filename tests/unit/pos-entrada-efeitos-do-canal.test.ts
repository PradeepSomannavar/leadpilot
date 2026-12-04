import { readFileSync } from "node:fs";

import { beforeEach, describe, expect, it, vi } from "vitest";

import type { EntradaDeMensagem } from "@/lib/channels/pos-entrada";
import { acelerarFollowupDoInbound, drenarEventosDoInbound } from "@/lib/dev/kick-local-pipeline";
import { palavraDeSaida } from "@/lib/prospecting/rodape-de-saida";

const audit = vi.fn(async () => {});
const ensureLeadOfConversation = vi.fn(async () => ({ criado: true, leadId: "lead-1" }) as never);

const closesRequest = vi.fn(async () => ({ lead: {}, jaEstava: false }) as never);

vi.mock("@/lib/audit", () => ({ audit: (...a: unknown[]) => audit(...(a as [])) }));
vi.mock("@/lib/leads/encerramento", () => ({
  encerraDemanda: (...a: unknown[]) => closesRequest(...(a as [])),
}));
vi.mock("@/lib/leads/nascimento-do-lead", () => ({
  garantirLeadDaConversa: (...a: unknown[]) => ensureLeadOfConversation(...(a as [])),
}));
vi.mock("@/lib/logger", () => ({
  logger: { info: vi.fn(), warn: vi.fn(), error: vi.fn() },
}));


const matchOriginBySchedule = vi.fn(async (..._a: unknown[]) => {
  sequence.push("origem:horario");
});
vi.mock("@/lib/leads/origem-por-horario", () => ({
  casarOrigemPorHorario: (...a: unknown[]) => matchOriginBySchedule(...a),
}));
vi.mock("@/lib/dev/kick-local-pipeline", () => ({
  acelerarFollowupDoInbound: vi.fn(async () => {}),
  drenarEventosDoInbound: vi.fn(async () => {}),
  acelerarPipelineDeEventos: vi.fn(async () => {}),
  kickLocalPipeline: vi.fn(async () => {}),
}));


let sequence: string[] = [];
let updateError: { message: string } | null = null;
let rpcError: { message: string } | null = null;
let historyContact: { id: string | null; count: number } = { id: "msg-1", count: 1 };
let historyError: { message: string } | null = null;
let lastUpdate: Record<string, unknown> | null = null;
let lastRpc: Record<string, unknown> | null = null;

let rpcCalls: Array<{ nome: string; args: Record<string, unknown> }> = [];
let filtersOfMessages: Array<[string, unknown]> = [];
let refCasado: { utm: Record<string, string> } | null = null;
let refGoogleCasado: { gclid: string; query_raw: Record<string, unknown> } | null = null;
let filtersDoRefGoogle: Record<string, unknown> = {};

let filtersDoRef: Record<string, unknown> = {};

let leadsOpen: Array<{ id: string }> = [];
let leadsError: { message: string } | null = null;

let filtersOfLeads: Array<[string, unknown]> = [];

let requestsOpen: Array<{ id: string; revision: number }> = [];
let requestsError: { message: string } | null = null;

let filtersOfRequests: Array<[string, unknown]> = [];


function chain(label: string): Record<string, unknown> {
  return new Proxy(
    {},
    {
      get(t, prop) {
        if (prop === "then") {
          return (resolve: (v: unknown) => void) => {
            sequence.push(label);
            return Promise.resolve({ error: updateError }).then(resolve);
          };
        }
        return () => chain(label);
      },
    },
  ) as Record<string, unknown>;
}

const admin = {
  from(table: string) {
    return {
      update(payload: Record<string, unknown>) {
        if (table === "google_ads_click_refs") {
          const consumption = {
            eq(column: string, value: unknown) {
              filtersDoRefGoogle[column] = value;
              return consumption;
            },
            is(column: string, value: unknown) {
              filtersDoRefGoogle[column] = value;
              return consumption;
            },
            select() { return consumption; },
            async maybeSingle() {
              sequence.push("update:google_ads_click_refs");
              const data = refGoogleCasado;
              refGoogleCasado = null;
              return { data, error: null };
            },
          };
          return consumption;
        }
        if (table === "meta_ads_click_refs") {
          const consumption = {
            eq(column: string, value: unknown) {
              filtersDoRef[column] = value;
              return consumption;
            },
            is(column: string, value: unknown) {
              filtersDoRef[column] = value;
              return consumption;
            },
            select(columns: string) {
              return consumption;
            },
            async maybeSingle() {
              sequence.push("update:meta_ads_click_refs");
              return { data: refCasado, error: null };
            },
          };
          return consumption;
        }
        lastUpdate = payload;
        return chain(`update:${table}`);
      },
      select(columns: string, options?: unknown) {
        const query = {
          eq(column: string, value: unknown) {
            if (table === "messages") filtersOfMessages.push([column, value]);
            if (table === "crm_leads") filtersOfLeads.push([column, value]);
            if (table === "demandas") filtersOfRequests.push([column, value]);
            return query;
          },
          order(columnLocal: string, options?: unknown) {
            return query;
          },
          limit(n: number) {
            return query;
          },
          async maybeSingle() {
            if (table !== "messages") return { data: null, count: null, error: null };
            sequence.push("select:messages");
            return {
              data: historyContact.id ? { id: historyContact.id } : null,
              count: historyContact.count,
              error: historyError,
            };
          },
        };


        if (table === "crm_leads") {
          return Object.assign(query, {
            then(resolve: (v: unknown) => void) {
              sequence.push("select:crm_leads");
              return Promise.resolve({ data: leadsOpen, error: leadsError }).then(resolve);
            },
          });
        }
        if (table === "demandas") {
          return Object.assign(query, {
            is(column: string, value: unknown) {
              filtersOfRequests.push([column, value]);
              return query;
            },
            then(resolve: (v: unknown) => void) {
              sequence.push("select:demandas");
              return Promise.resolve({ data: requestsOpen, error: requestsError }).then(resolve);
            },
          });
        }
        return query;
      },
    };
  },
  async rpc(name: string, args: Record<string, unknown>) {
    rpcCalls.push({ nome: name, args });
    lastRpc = args;
    sequence.push(`rpc:${args.p_event_type ?? name}`);
    return { error: rpcError };
  },
} as never;

const ENTRY: EntradaDeMensagem = {
  organizationId: "org-1",
  contactId: "contato-1",
  conversationId: "conversa-1",
  messageId: "msg-1",
  channelSessionId: "sessao-1",
  texto: "oi, tudo bem?",
  nomeDoContato: "Client",
  requestId: "req-1",
  origem: "canal_de_teste",
};

async function run(over: Partial<EntradaDeMensagem> = {}) {
  const { aplicarEfeitosPosEntrada: applyEffectsPostEntry } = await import("@/lib/channels/pos-entrada");
  await applyEffectsPostEntry(admin, { ...ENTRY, ...over });
}

beforeEach(() => {
  sequence = [];
  updateError = null;
  rpcError = null;
  historyContact = { id: "msg-1", count: 1 };
  historyError = null;
  lastUpdate = null;
  lastRpc = null;
  rpcCalls = [];
  filtersOfMessages = [];
  refCasado = { utm: { utm_campaign: "black-friday", utm_ad: "video-depoimento-v3" } };
  refGoogleCasado = null;
  filtersDoRefGoogle = {};
  filtersDoRef = {};
  leadsOpen = [];
  leadsError = null;
  filtersOfLeads = [];
  requestsOpen = [];
  requestsError = null;
  filtersOfRequests = [];
  closesRequest.mockReset();
  closesRequest.mockResolvedValue({ lead: {}, jaEstava: false } as never);
  audit.mockClear();
  matchOriginBySchedule.mockClear();
  ensureLeadOfConversation.mockClear();
  ensureLeadOfConversation.mockResolvedValue({ criado: true, leadId: "lead-1" } as never);
  vi.mocked(acelerarFollowupDoInbound).mockReset();
  vi.mocked(drenarEventosDoInbound).mockReset();
});

describe("the order of the three effects", () => {
  it("opt-out happens BEFORE the lead is born", async () => {
    let leadSawSequence: string[] = [];
    ensureLeadOfConversation.mockImplementation(async () => {
      leadSawSequence = [...sequence];
      return { criado: true, leadId: "lead-1" } as never;
    });

    await run({ texto: "PARAR" });

    expect(leadSawSequence, "o lead nasceu antes de o opt-out ser gravado").toContain(
      "update:contacts",
    );
  });

  it("the lead is born BEFORE the agent is agreed", async () => {


    let leadAlreadyHadNascido = false;
    ensureLeadOfConversation.mockImplementation(async () => {
      leadAlreadyHadNascido = !sequence.includes("rpc:ai_agent.dispatch_requested");
      return { criado: true, leadId: "lead-1" } as never;
    });

    await run();

    expect(leadAlreadyHadNascido, "o despacho saiu antes do lead").toBe(true);
    expect(sequence).toContain("rpc:ai_agent.dispatch_requested");
  });
});

describe("opt-out", () => {
  it("Block the contact when the message asks to leave", async () => {
    await run({ texto: "quero PARAR de receber" });
    expect(lastUpdate).toMatchObject({ is_blocked: true, blocked_reason: "stop_keyword" });
  });

  it("the word that the cold approach PROMISES is the one that blocks here — the return of the noose", async () => {
    for (const locale of ["pt-BR", "es-AR", "en-US"]) {
      lastUpdate = null;
      await run({ texto: palavraDeSaida(locale) });
      expect(
        lastUpdate,
        `o rodapé de ${locale} promete "${palavraDeSaida(locale)}" e a ingestão não bloqueou`,
      ).toMatchObject({ is_blocked: true, blocked_reason: "stop_keyword" });
    }
  });

  it("DO NOT block anyone who just wrote a similar word", async () => {
    await run({ texto: "amanhã ele sairá do escritório e pararão as obras" });
    expect(sequence, "bloqueou por uma palavra que só CONTÉM o termo").not.toContain(
      "update:contacts",
    );
  });

  it.each([
    "tem como parar a dor?",
    "posso sair antes das 15h?",
    "preciso sair mais cedo da consulta",
    "quero parar o tratamento por enquanto",
    "dá pra parar o sangramento em casa?",
    "cancelar",
    "Cancelar.",
    "quero cancelar a inscrição",
    "posso cancelar a inscrição e voltar depois?",
  ])("DO NOT block anyone who uses the word talking about something else: %s", async (text) => {
    await run({ texto: text });
    expect(sequence, `bloqueou "${text}", que não é pedido de descadastro`).not.toContain(
      "update:contacts",
    );
    expect(sequence, `encerrou demandas de "${text}", que não é pedido de descadastro`).not.toContain(
      "encerra:lead-a",
    );
  });

  it.each([
    "pode parar de mandar mensagem",
    "para de me mandar isso",
    "não quero mais receber nada de vocês",
    "me tira dessa lista",
    "quero cancelar a inscrição das mensagens",
  ])("blocks the unsubscribe request written in full: %s", async (text) => {


    await run({ texto: text });
    expect(lastUpdate, `não bloqueou "${text}"`).toMatchObject({
      is_blocked: true,
      blocked_reason: "stop_keyword",
    });
  });

  it("textless message doesn't block anyone", async () => {
    await run({ texto: null });
    expect(sequence).not.toContain("update:contacts");
  });

  it("logs the lock audit", async () => {

    await run({ texto: "STOP" });
    expect(audit).toHaveBeenCalledWith(
      expect.objectContaining({ action: "contact.blocked", organizationId: "org-1" }),
    );
  });

  it("failure to write lock DOES NOT prevent rest of ingestion", async () => {


    updateError = { message: "banco indisponível" };
    await run({ texto: "PARAR" });
    expect(ensureLeadOfConversation).toHaveBeenCalled();
    expect(sequence).toContain("rpc:ai_agent.dispatch_requested");
  });
});

describe("opt-out closes the open trade as lost", () => {
  it("whoever asks to leave has every open trade closed as a loss requested by the customer", async () => {
    leadsOpen = [{ id: "lead-a" }, { id: "lead-b" }];

    await run({ texto: "PARAR" });

    expect(closesRequest).toHaveBeenCalledTimes(2);
    for (const [i, leadId] of ["lead-a", "lead-b"].entries()) {
      const [customer, ctx, entry] = closesRequest.mock.calls[i] as unknown as [
        unknown,
        Record<string, unknown>,
        Record<string, unknown>,
      ];
      expect(customer).toBe(admin);
      expect(ctx).toMatchObject({
        organization_id: "org-1",

        actor: { type: "webhook_source", id: "canal-inbound" },
      });
      expect(entry).toMatchObject({
        leadId,
        desfecho: "lost",
        motivo: "opted_out_of_messages",
      });
      expect(entry.motivo).not.toBe("requested_by_customer");
    }
  });

  it("reads only OPEN business from the contact, in the right organization", async () => {
    await run({ texto: "PARAR" });

    expect(filtersOfLeads).toEqual(
      expect.arrayContaining([
        ["organization_id", "org-1"],
        ["contact_id", "contato-1"],
        ["status", "open"],
      ]),
    );
  });

  it("closes AFTER recording the block and BEFORE the lead is born", async () => {
    leadsOpen = [{ id: "lead-a" }];
    closesRequest.mockImplementation(async () => {
      sequence.push("encerra:lead-a");
      return { lead: {}, jaEstava: false } as never;
    });
    ensureLeadOfConversation.mockImplementation(async () => {
      sequence.push("lead-nasce");
      return { criado: false, motivo: "contato_bloqueado" } as never;
    });

    await run({ texto: "PARAR" });

    const lock = sequence.indexOf("update:contacts");
    const closes = sequence.indexOf("encerra:lead-a");
    const isborn = sequence.indexOf("lead-nasce");
    expect(lock, "o bloqueio não foi gravado").toBeGreaterThanOrEqual(0);
    expect(closes, "o negócio não foi encerrado").toBeGreaterThan(lock);
    expect(isborn, "o lead nasceu antes do fechamento").toBeGreaterThan(closes);
  });

  it("message that doesn't ask to leave doesn't close anything", async () => {
    leadsOpen = [{ id: "lead-a" }];

    await run({ texto: "oi, tudo bem?" });

    expect(closesRequest).not.toHaveBeenCalled();
    expect(sequence).not.toContain("select:crm_leads");
  });

  it("failure to record the block does NOT close the business of those who the system did not protect", async () => {
    updateError = { message: "boom" };
    leadsOpen = [{ id: "lead-a" }];

    await run({ texto: "PARAR" });

    expect(closesRequest).not.toHaveBeenCalled();
  });

  it("a deal that doesn't close doesn't prevent the next or the rest of the intake", async () => {
    leadsOpen = [{ id: "lead-a" }, { id: "lead-b" }];
    closesRequest.mockRejectedValueOnce(new Error("pipeline_no_lost_stage"));

    await run({ texto: "PARAR" });

    expect(closesRequest).toHaveBeenCalledTimes(2);
    expect(ensureLeadOfConversation).toHaveBeenCalledTimes(1);
    expect(sequence).toContain("rpc:ai_agent.dispatch_requested");
  });

  it("failure to read business does not prevent the rest of the ingestion", async () => {
    leadsError = { message: "leitura falhou" };

    await run({ texto: "PARAR" });

    expect(closesRequest).not.toHaveBeenCalled();
    expect(sequence).toContain("rpc:ai_agent.dispatch_requested");
  });
});

describe("opt-out closes the contact's open demands (#3288)", () => {
  const closures = () => rpcCalls.filter((c) => c.nome === "fn_demanda_encerrar");

  it("each open demand is closed as closed_by_client, with the review read", async () => {


    requestsOpen = [
      { id: "dem-1", revision: 3 },
      { id: "dem-2", revision: 7 },
    ];

    await run({ texto: "PARAR" });

    const calls = closures();
    expect(calls).toHaveLength(2);
    expect(calls[0]?.args).toMatchObject({
      p_org: "org-1",
      p_demanda: "dem-1",
      p_expected: 3,
      p_desfecho: "encerrada_pelo_cliente",
    });
    expect(calls[1]?.args).toMatchObject({ p_demanda: "dem-2", p_expected: 7 });


    expect(audit).toHaveBeenCalledWith(
      expect.objectContaining({
        action: "demanda.encerrada",
        organizationId: "org-1",
        resourceType: "demanda",
        resourceId: "dem-1",
        metadata: expect.objectContaining({
          actor_id: "canal-inbound",
          desfecho: "encerrada_pelo_cliente",
        }),
      }),
    );
  });

  it("read only the contact's OPEN ones, in the right organization", async () => {
    await run({ texto: "PARAR" });

    expect(filtersOfRequests).toEqual(
      expect.arrayContaining([
        ["organization_id", "org-1"],
        ["contact_id", "contato-1"],
        ["fechada_em", null],
      ]),
    );
    expect(closures()).toHaveLength(0);
  });

  it("contact without open demand travels the path without error and without rpc", async () => {
    await expect(run({ texto: "PARAR" })).resolves.toBeUndefined();
    expect(closures()).toHaveLength(0);

    expect(sequence).toContain("rpc:ai_agent.dispatch_requested");
  });

  it("message that does not ask to leave does not read or close demand", async () => {
    requestsOpen = [{ id: "dem-1", revision: 1 }];

    await run({ texto: "oi, tudo bem?" });

    expect(sequence).not.toContain("select:demandas");
    expect(closures()).toHaveLength(0);
  });

  it("failure to close a demand does not drop intake", async () => {
    requestsOpen = [{ id: "dem-1", revision: 1 }];
    rpcError = { message: "demanda_stale" };

    await expect(run({ texto: "PARAR" })).resolves.toBeUndefined();


    expect(closures()).toHaveLength(1);
    expect(sequence).toContain("rpc:ai_agent.dispatch_requested");
    expect(audit).not.toHaveBeenCalledWith(
      expect.objectContaining({ action: "demanda.encerrada" }),
    );
  });
});

describe("agent dispatch", () => {
  it("issues with the payload that the consumer reads, field by field", async () => {


    await run();
    expect(lastRpc).toMatchObject({
      p_event_type: "ai_agent.dispatch_requested",
      p_entity_kind: "message",
      p_entity_id: "msg-1",
      p_organization_id: "org-1",
      p_payload: {
        organization_id: "org-1",
        conversation_id: "conversa-1",
        contact_id: "contato-1",
        channel_session_id: "sessao-1",
        inbound_message_id: "msg-1",
      },
    });
  });

  it("without message id DOES NOT dispatch", async () => {


    await run({ messageId: null });
    expect(sequence).not.toContain("rpc:ai_agent.dispatch_requested");
  });

  it("emit failure does not knock down intake", async () => {
    rpcError = { message: "rpc fora do ar" };
    await expect(run()).resolves.toBeUndefined();
  });
});

describe("lead birth", () => {
  it("without ID returned from INSERT still trying to open demand without creating CTWA proof", async () => {
    await run({ messageId: null });

    expect(ensureLeadOfConversation).toHaveBeenCalledTimes(1);
    expect(ensureLeadOfConversation).toHaveBeenCalledWith(
      expect.anything(),
      expect.objectContaining({
        organizationId: "org-1",
        contactId: "contato-1",
        conversationId: "conversa-1",
        messageId: null,
      }),
    );
    expect(sequence).not.toContain("rpc:ai_agent.dispatch_requested");
  });

  it("a new attempt after a failed birth preserves the same identity", async () => {
    ensureLeadOfConversation
      .mockRejectedValueOnce(new Error("falha transitoria") as never)
      .mockResolvedValueOnce({ criado: false, motivo: "ja_existe" } as never);

    await expect(run({ messageId: null })).resolves.toBeUndefined();
    await expect(run({ messageId: null })).resolves.toBeUndefined();

    expect(ensureLeadOfConversation).toHaveBeenCalledTimes(2);
    for (const number of [1, 2]) {
      expect(ensureLeadOfConversation).toHaveBeenNthCalledWith(
        number,
        expect.anything(),
        expect.objectContaining({
          organizationId: "org-1",
          contactId: "contato-1",
          conversationId: "conversa-1",
          messageId: null,
        }),
      );
    }
    expect(sequence).not.toContain("rpc:ai_agent.dispatch_requested");
  });

  it("takes the name of the contact to name the card", async () => {
    await run({ nomeDoContato: "Marcela" });
    expect(ensureLeadOfConversation).toHaveBeenCalledWith(
      expect.anything(),
      expect.objectContaining({ nomeDoContato: "Marcela", conversationId: "conversa-1" }),
    );
  });

  it("Instagram's conversation business was born with Instagram origins, not WhatsApp", async () => {


    await run({ canal: "instagram" });
    expect(ensureLeadOfConversation).toHaveBeenCalledWith(
      expect.anything(),
      expect.objectContaining({
        origem: expect.objectContaining({
          source: "instagram",
          motivo: "first message received on Instagram",
        }),
      }),
    );
  });

  it("without an informed channel, the origin remains WhatsApp — the QR and the official one do not change", async () => {
    await run();
    expect(ensureLeadOfConversation).toHaveBeenCalledWith(
      expect.anything(),
      expect.objectContaining({ origem: expect.objectContaining({ source: "whatsapp" }) }),
    );
  });

  it("exception at birth does not prevent the dispatch", async () => {
    ensureLeadOfConversation.mockRejectedValue(new Error("funil não configurado") as never);
    await run();
    expect(sequence).toContain("rpc:ai_agent.dispatch_requested");
  });
});

describe("both channels use the same pitch", () => {
  const ZERNIO = readFileSync("lib/channels/zernio/ingest.ts", "utf8");
  const WAHA = readFileSync("lib/waha/ingest.ts", "utf8");
  const META = readFileSync("lib/channels/meta/ingest.ts", "utf8");

  it("the intermediated channel calls on BOTH insertion paths", () => {
    const calls = [...ZERNIO.matchAll(/await efeitosDaEntrada\(/g)];
    expect(calls.length, "faltou o passo em um dos caminhos").toBe(3);
  });

  it("the intermediated channel only applies the effects to the INPUT", () => {

    expect(ZERNIO).toMatch(/if \(msg\.direction !== "inbound"\) return;/);
  });

  it("the QR channel delegates to the shared instead of reimplementing", () => {
    expect(WAHA).toMatch(/await aplicarEfeitosPosEntrada\(admin, \{/);
  });

  it("the official channel also agrees the follow-up in the same step", () => {
    expect(META).toMatch(/await aplicarEfeitosPosEntrada\(admin, \{/);
  });

  it("and no longer keeps a private copy of the opt-out rule", () => {


    expect(WAHA, "o canal por QR voltou a ter regex própria de STOP").not.toMatch(
      /STOP\|PARAR\|SAIR\|UNSUBSCRIBE/,
    );
  });

  it("wakes up the follow-up of the contact with the message that arrived", async () => {
    await run();
    expect(acelerarFollowupDoInbound).toHaveBeenCalledWith(
      admin,
      expect.objectContaining({
        organizationId: "org-1",
        contactId: "contato-1",
        messageId: "msg-1",
        texto: "oi, tudo bem?",
      }),
    );
  });

  it("advance follow-up BEFORE waking up the agent", async () => {
    vi.mocked(acelerarFollowupDoInbound).mockImplementation(async () => {
      sequence.push("acelerar-followup");
    });
    await run();
    const followUp = sequence.indexOf("acelerar-followup");
    const agent = sequence.indexOf("rpc:ai_agent.dispatch_requested");
    expect(followUp).toBeGreaterThanOrEqual(0);
    expect(agent).toBeGreaterThan(followUp);
  });

  it("ask for agent shift BEFORE draining the event_log", async () => {
    vi.mocked(acelerarFollowupDoInbound).mockImplementation(async () => {
      sequence.push("acelerar-followup");
    });
    vi.mocked(drenarEventosDoInbound).mockImplementation(async () => {
      sequence.push("drenar-event-log");
    });
    await run();
    expect(sequence.filter((p) => /acelerar|drenar|dispatch_requested/.test(p))).toEqual([
      "acelerar-followup",
      "rpc:ai_agent.dispatch_requested",
      "drenar-event-log",
    ]);
    expect(drenarEventosDoInbound).toHaveBeenCalledWith(
      admin,
      expect.objectContaining({ organizationId: "org-1", contactId: "contato-1" }),
    );
  });

  it("the opt-out vocabulary lives in one place", () => {
    const ingestao = readFileSync("lib/channels/pos-entrada.ts", "utf8");
    expect(ingestao).toMatch(/from "@\/lib\/opt-out\/deteccao"/);
    expect(ingestao, "a ingestão voltou a ter regra própria de opt-out").not.toMatch(
      /STOP\|PARAR\|SAIR\|UNSUBSCRIBE/,
    );
  });
});


describe("the origin of the page that came in the text", () => {
  const marcador = (utm: Record<string, string>) =>
    `[dk1:${Buffer.from(JSON.stringify(utm), "utf8").toString("base64url")}]`;

  const CODE = marcador({
    utm_source: "instagram",
    utm_medium: "social",
    utm_campaign: "pesquisa-preco",
    gclid: "Cj0KCQjw",
  });

  const namesOfRpc = () => rpcCalls.map((c) => c.nome);
  const indexDoRpc = (name: string) => rpcCalls.findIndex((c) => c.nome === name);

  it("stamp the origin on the contact BEFORE the card is born", async () => {
    ensureLeadOfConversation.mockImplementationOnce(async () => {
      sequence.push("lead:nascimento");
      return { criado: true, leadId: "lead-1" } as never;
    });

    await run({ texto: `oi! vi voces no site ${CODE}` });

    const i = indexDoRpc("fn_estampar_atribuicao_de_anuncio");
    expect(i, "a origem da página não foi estampada no contato").toBeGreaterThanOrEqual(0);
    expect(
      sequence.indexOf("lead:nascimento"),
      "o card nasceu antes da origem ser gravada",
    ).toBeGreaterThan(sequence.indexOf("rpc:fn_estampar_atribuicao_de_anuncio"));
    expect(rpcCalls[i]?.args).toMatchObject({
      p_contact: "contato-1",
      p_platform: "site",
      p_metadata: { ad_platform: "site", utm_source: "instagram", gclid: "Cj0KCQjw" },
    });
  });

  it("no code in the text, nothing is stamped", async () => {
    await run({ texto: "oi, tudo bem?" });
    expect(namesOfRpc()).not.toContain("fn_estampar_atribuicao_de_anuncio");
  });

  it("illegible marker does not print and does not impede the card", async () => {
    await run({ texto: "oi [dk1:%%%%nao-e-carga%%%%]" });
    expect(namesOfRpc()).not.toContain("fn_estampar_atribuicao_de_anuncio");
    expect(ensureLeadOfConversation).toHaveBeenCalled();
  });

  it("if the bank refuses the stamping, the other effects follow", async () => {
    rpcError = { message: "permission denied" };
    await run({ texto: `oi ${CODE}` });
    expect(namesOfRpc()).toContain("fn_estampar_atribuicao_de_anuncio");
    expect(ensureLeadOfConversation).toHaveBeenCalled();
    expect(vi.mocked(acelerarFollowupDoInbound)).toHaveBeenCalled();
  });

  it("in the SECOND message from the contact the code is NOT printed", async () => {
    historyContact = { id: "msg-0", count: 2 };
    await run({ texto: `oi! vi voces no site ${CODE}`, messageId: "msg-1" });
    expect(namesOfRpc()).not.toContain("fn_estampar_atribuicao_de_anuncio");
    expect(ensureLeadOfConversation).toHaveBeenCalled();
  });

  it("the history read is that of THIS contact, in this organization — each uuid in its column", async () => {
    await run({ texto: `oi ${CODE}` });
    expect(filtersOfMessages).toContainEqual(["organization_id", ENTRY.organizationId]);
    expect(filtersOfMessages).toContainEqual(["contact_id", ENTRY.contactId]);
  });

  it("look at the history BEFORE writing to the contact", async () => {


    await run({ texto: `oi ${CODE}` });
    const reading = sequence.indexOf("select:messages");
    expect(reading).toBeGreaterThanOrEqual(0);
    expect(reading).toBeLessThan(sequence.indexOf("rpc:fn_estampar_atribuicao_de_anuncio"));
  });

  it("redelivery prints only when the contact has an incoming message", async () => {
    historyContact = { id: "msg-1", count: 3 };
    await run({ texto: `oi ${CODE}`, messageId: null });
    expect(namesOfRpc()).not.toContain("fn_estampar_atribuicao_de_anuncio");

    historyContact = { id: "msg-1", count: 1 };
    await run({ texto: `oi ${CODE}`, messageId: null });
    expect(namesOfRpc()).toContain("fn_estampar_atribuicao_de_anuncio");
  });

  it("failure to read history DOES NOT record origin and does not drop ingestion", async () => {
    historyError = { message: "banco fora do ar" };
    await expect(run({ texto: `oi ${CODE}` })).resolves.toBeUndefined();
    expect(namesOfRpc()).not.toContain("fn_estampar_atribuicao_de_anuncio");
    expect(ensureLeadOfConversation).toHaveBeenCalled();
    expect(vi.mocked(acelerarFollowupDoInbound)).toHaveBeenCalled();
  });
});

describe("the short ref of the page that came in the text", () => {
  const REF = "[ref:K7M2P9]";

  const DK_1 = `[dk1:${Buffer.from(JSON.stringify({ utm_campaign: "dia-das-maes" }), "utf8").toString("base64url")}]`;
  const namesOfRpc = () => rpcCalls.map((c) => c.nome);

  it("matches the ref and prints the UTMs stored on the server", async () => {
    await run({ texto: `Olá! Vim pelo site. ${REF}` });

    const estampa = rpcCalls.find((c) => c.nome === "fn_estampar_atribuicao_de_anuncio");
    expect(estampa, "a origem do ref não foi estampada").toBeDefined();
    expect(estampa?.args.p_platform).toBe("site");
    const metadata = estampa?.args.p_metadata as Record<string, unknown>;
    expect(metadata.utm_campaign).toBe("black-friday");
    expect(metadata.utm_ad).toBe("video-depoimento-v3");
  });

  it("consumption filters by organization and by ref not yet used", async () => {
    await run({ texto: `oi ${REF}` });

    expect(filtersDoRef.organization_id).toBe("org-1");
    expect(filtersDoRef.token).toBe("K7M2P9");
    expect(filtersDoRef.matched_at).toBeNull();
  });

  it("outside the first message the ref is NOT consumed", async () => {
    historyContact = { id: "outra-msg", count: 4 };

    await run({ texto: `oi ${REF}` });

    expect(sequence).not.toContain("update:meta_ads_click_refs");
    expect(namesOfRpc()).not.toContain("fn_estampar_atribuicao_de_anuncio");
  });

  it("ref that doesn't match doesn't print anything and the intake continues", async () => {
    refCasado = null;

    await expect(run({ texto: `oi ${REF}` })).resolves.toBeUndefined();

    expect(namesOfRpc()).not.toContain("fn_estampar_atribuicao_de_anuncio");
    expect(ensureLeadOfConversation).toHaveBeenCalled();
  });

  it("with `[dk1:]` in the text, the ref doesn't even go to the bank", async () => {


    await run({ texto: `oi ${DK_1} ${REF}` });

    expect(sequence).not.toContain("update:meta_ads_click_refs");
    expect(namesOfRpc()).toContain("fn_estampar_atribuicao_de_anuncio");
  });
});

describe("the Google click is handled by the common channel path", () => {
  it.each(["waha_webhook", "meta_cloud_webhook", "zernio_webhook"])(
    "%s takes the campaign to its birth, including old contact still without origin",
    async (origin) => {
      historyContact = { id: "mensagem-antiga", count: 10 };
      refGoogleCasado = { gclid: "clique", query_raw: {
        utm_campaign: "Campanha atual", utm_adset: "Group", campaignid: "123", adgroupid: "456",
      } };
      ensureLeadOfConversation.mockImplementationOnce(async (...args: unknown[]) => {
        expect(sequence).toContain("rpc:fn_estampar_atribuicao_de_anuncio");
        expect(args[1]).toMatchObject({ atribuicaoDaMensagem: {
          plataforma: "google_ads", metadadosDaCampanha: {
            utm_campaign: "Campanha atual", utm_adset: "Group", google_campaign_id: "123", google_adgroup_id: "456",
          },
        } });
        return { criado: true, leadId: "lead-1" } as never;
      });
      await run({ origem: origin, texto: "Olá [ref:K7M2P9]" });
      expect(ensureLeadOfConversation).toHaveBeenCalledTimes(1);
      expect(filtersDoRefGoogle).toMatchObject({ organization_id: "org-1", token: "K7M2P9", matched_at: null });
      expect(sequence).not.toContain("update:meta_ads_click_refs");
      expect(filtersOfMessages).toEqual([]);
    },
  );

  it("without ref does not consult the Google click table", async () => {
    await run();
    expect(sequence).not.toContain("update:google_ads_click_refs");
  });
  it("ref received on social network does not consume click reserved for WhatsApp", async () => {
    refGoogleCasado = { gclid: "clique", query_raw: { utm_campaign: "Real" } };
    await run({ canal: "instagram", texto: "Olá [ref:K7M2P9]" });
    expect(sequence).not.toContain("update:google_ads_click_refs");
    expect(refGoogleCasado).not.toBeNull();
  });
});

describe("without code in the text, the origin may come from the time of the click", () => {
  const REF = "[ref:K7M2P9]";
  const DK_1 = `[dk1:${Buffer.from(JSON.stringify({ utm_campaign: "x" }), "utf8").toString("base64url")}]`;

  it("Attempt inference with input from this message", async () => {
    await run({ texto: "oi, quero saber do produto" });

    expect(matchOriginBySchedule).toHaveBeenCalledTimes(1);
    expect(matchOriginBySchedule.mock.calls[0]?.[1]).toMatchObject({
      organizationId: "org-1",
      contactId: "contato-1",
      messageId: "msg-1",
      channelSessionId: "sessao-1",
    });
  });

  it("and try it BEFORE the card is born", async () => {
    ensureLeadOfConversation.mockImplementationOnce(async () => {
      sequence.push("lead:nascimento");
      return { criado: true, leadId: "lead-1" } as never;
    });
    await run({ texto: "oi" });

    expect(sequence.indexOf("origem:horario")).toBeGreaterThanOrEqual(0);
    expect(sequence.indexOf("lead:nascimento")).toBeGreaterThan(sequence.indexOf("origem:horario"));
  });

  it("with `[ref:]` in the text, the proof rules and the inference doesn't even run", async () => {
    await run({ texto: `oi ${REF}` });
    expect(matchOriginBySchedule).not.toHaveBeenCalled();
  });

  it("with `[dk1:]` in the text, neither", async () => {
    await run({ texto: `oi ${DK_1}` });
    expect(matchOriginBySchedule).not.toHaveBeenCalled();
  });
});
