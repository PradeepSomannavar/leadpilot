import { describe, expect, it } from "vitest";

import {
  EVENTO_CASO_ABERTO,
  aplicaAvisoDeCaso,
  type AvisoDb,
  type AvisoDeps,
  type EntregaDoAviso,
} from "@/lib/escalacao/aviso-ao-suporte";
import type { EventRow } from "@/lib/event-log/dispatcher";

import {
  FRASE_AO_CLIENTE_EM_PEDIDO_SOBRE_CASO_ABERTO,
  openCase,
  registrarNotaDoAgente,
  type CaseIds,
} from "./human-cases";

const NOW = new Date("2026-10-21T14:00:00.000Z");
const ORG = "11111111-1111-4111-8111-111111111111";
const CONVERSATION = "22222222-2222-4222-8222-222222222222";
const CASE_OLD = "33333333-3333-4333-8333-333333333333";
const CHANNEL = "44444444-4444-4444-8444-444444444444";
const DESTINATION = "+553****6398";

const ids: CaseIds = { tenantId: ORG, conversationId: CONVERSATION };


const REQUEST_NEW = {
  title: "Liberar acesso ao painel novo",
  summary: "O cliente pediu outra coisa depois do caso já aberto.",
  blocker: "Precisa de uma pessoa para liberar.",
};

function poolOfEngine(rowsLocal: Array<{ case_id: string }>, rowCount = rowsLocal.length) {
  const queries: Array<{ sql: string; params: unknown[] }> = [];
  const pool = {
    query: (sql: string, params: unknown[]) => {
      queries.push({ sql, params });
      return Promise.resolve({ rows: rowsLocal, rowCount });
    },
  } as never;
  return { pool, consultas: queries };
}


function delivery(over: Partial<EntregaDoAviso> = {}): EntregaDoAviso {
  return {
    id: "55555555-5555-4555-8555-555555555555",
    organization_id: ORG,
    case_id: CASE_OLD,
    destino: DESTINATION,
    status: "pendente",
    tentativas: 0,
    created_at: new Date(NOW.getTime() - 60_000).toISOString(),
    updated_at: new Date(NOW.getTime() - 60_000).toISOString(),
    ...over,
  };
}

function buildsNotice() {
  const deliveries = new Map<string, EntregaDoAviso>();
  const eventsOfCase: Array<{ kind: string; actorKind: string }> = [];
  const sends: string[] = [];

  const db: AvisoDb = {
    async carregaConfig() {
      return {
        organization_id: ORG,
        channel_session_id: CHANNEL,
        telefone_destino: DESTINATION,
        destino_jid: null,
        ligado: true,
        resposta_whatsapp_habilitada: false,
      };
    },
    async carregaCaso() {
      return {
        id: CASE_OLD,
        organization_id: ORG,
        conversation_id: CONVERSATION,
        kind: "acesso",
        source: "agent",
        status: "awaiting_human",
        title: REQUEST_NEW.title,
        summary: REQUEST_NEW.summary,
        blocker: REQUEST_NEW.blocker,
      };
    },
    async contatoAnonimizado() {
      return false;
    },
    async reivindicaEntrega(input) {
      const key = `${input.caseId}:${input.destino}`;
      const existing = deliveries.get(key);
      if (existing) return { criada: false, entrega: existing };
      const newValue = delivery({ destino: input.destino, case_id: input.caseId });
      deliveries.set(key, newValue);
      return { criada: true, entrega: newValue };
    },
    async atualizaEntrega(_org, deliveryId, patch) {
      for (const [keyLocal, row] of deliveries) {
        if (row.id !== deliveryId) continue;
        deliveries.set(keyLocal, { ...row, ...patch } as EntregaDoAviso);
      }
    },
    async cancelaPendentesDoCaso() {
      return 0;
    },
    async carregaCanal() {
      return { id: CHANNEL, status: "WORKING", archived_at: null, aceitaMensagemLivre: true };
    },
    async destinoEhDaPropriaOrganizacao() {
      return false;
    },
    async avisaNaCentral() {},
    async registraEventoDoCaso({ kind, actorKind }) {
      eventsOfCase.push({ kind, actorKind });
    },
    async registraJidDoAviso() {},
    async nomeDoContato() {
      return "Maria";
    },
    async marcaDaOrganizacao() {
      return { nome: "Acme", idioma: "en" };
    },
  };

  const deps: AvisoDeps = {
    db,
    transporte: {
      async configurado() {
        return true;
      },
      async resolveDestino(_org, _channel, phone) {
        return `${phone.replace(/\D/g, "")}@c.us`;
      },
      async envia(_org, _channelLocal, to) {
        sends.push(to);
        return { externalId: "wamid.X" };
      },
    },
    pacing: {
      async decide() {
        return { liberado: true };
      },
      async registraEnvio() {},
    },
    clock: () => NOW,
    urlPublica: "https://crm.exemplo.com.br",
    origemDoDreno: () => "worker",
    audita: () => {},
  };

  return { deps, entregas: deliveries, eventosDoCaso: eventsOfCase, envios: sends };
}


const ROW_OF_CASE: EventRow = {
  id: "66666666-6666-4666-8666-666666666666",
  organization_id: ORG,
  event_type: EVENTO_CASO_ABERTO,
  entity_kind: "agent_case",
  entity_id: CASE_OLD,
  payload: {
    case_id: CASE_OLD,
    conversation_id: CONVERSATION,
    contact_id: "77777777-7777-4777-8777-777777777777",
    source: "agent",
  },
  metadata: {},
  consumed_by: [],
  attempts: 0,
  created_at: new Date(NOW.getTime() - 30_000).toISOString(),
};

describe("new request in an already open case (#3097)", () => {
  it("guard rejection returns INSTRUCTIONS: forbids claiming team notification and says what the customer may hear", async () => {


    const { pool } = poolOfEngine([]);

    const res = await openCase(pool, ids, REQUEST_NEW);

    expect(res.ok).toBe(false);
    if (res.ok) throw new Error("a guarda de caso aberto deveria recusar");
    expect(res.error.code).toBe("case_already_open");

    const instruction = res.error.message;

    expect(instruction).toContain("the team was NOT notified of this new request, and nothing new went out to anyone now.");

    expect(instruction).toContain("DON'T tell the customer the team was called, notified or that the request was forwarded, and don't promise a time frame or that someone will reply because of it.");
    expect(instruction).toContain("não prometa prazo");


    expect(instruction).not.toContain("outro assunto");
    expect(instruction).toContain("Se você tiver a ferramenta crm_add_case_note");
    expect(instruction).toContain("NÃO use provide_case_update");
    expect(instruction).toContain("Só diga ao cliente que o pedido ficou registrado no caso se você registrou de fato");
    expect(instruction).toContain(FRASE_AO_CLIENTE_EM_PEDIDO_SOBRE_CASO_ABERTO);

    expect(FRASE_AO_CLIENTE_EM_PEDIDO_SOBRE_CASO_ABERTO).not.toContain("registrado no caso");
  });

  it("control — the first request is unchanged: no open case means a new case without instructions", async () => {
    const { pool, consultas: queriesLocal } = poolOfEngine([{ case_id: CASE_OLD }]);

    const res = await openCase(pool, ids, REQUEST_NEW);

    expect(res).toEqual({ ok: true, caseId: CASE_OLD });


    expect(queriesLocal).toHaveLength(1);
    expect(queriesLocal[0]!.sql).toContain("insert into agent_cases");
    expect(queriesLocal[0]!.sql).toContain("'opened'");
  });

  it("agent notes in the open case record agent_noted and NEVER alert_sent; notes notify nobody", async () => {
    const { pool, consultas: queriesLocal2 } = poolOfEngine([], 1);

    const recorded = await registrarNotaDoAgente(pool, ORG, CASE_OLD, "pedido novo do cliente");

    expect(recorded).toBe(true);
    expect(queriesLocal2).toHaveLength(1);
    expect(queriesLocal2[0]!.sql).toContain("'agent_noted'");


    expect(queriesLocal2.some((c) => c.sql.includes("alert_sent"))).toBe(false);
  });

  it("control — sends ONE notice per case; a new request creates neither a row nor a second notice", async () => {
    const { deps, entregas: deliveriesLocal, eventosDoCaso: eventsOfCaseLocal, envios: sendsLocal } = buildsNotice();


    const first = await aplicaAvisoDeCaso(deps, ROW_OF_CASE);
    expect(first.status).toBe("ok");
    expect(deliveriesLocal.size).toBe(1);
    expect(sendsLocal).toHaveLength(1);
    expect(eventsOfCaseLocal).toEqual([{ kind: "alert_sent", actorKind: "system" }]);



    const second = await aplicaAvisoDeCaso(deps, ROW_OF_CASE);
    expect(second.status).toBe("skipped");
    expect(second.detail).toContain("ja_resolvido:enviado");
    expect(deliveriesLocal.size).toBe(1);
    expect(sendsLocal).toHaveLength(1);
    expect(eventsOfCaseLocal).toHaveLength(1);

    expect(eventsOfCaseLocal.filter((e) => e.kind !== "alert_sent")).toHaveLength(0);
  });
});
