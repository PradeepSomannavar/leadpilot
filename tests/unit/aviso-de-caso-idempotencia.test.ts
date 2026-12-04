import { describe, expect, it } from "vitest";

import {
  EVENTO_CASO_ABERTO,
  TETO_ABSOLUTO_DE_TENTATIVAS,
  VALIDADE_DA_ENTREGA_MS,
  aplicaAvisoDeCaso,
  type AvisoDeps,
} from "@/lib/escalacao/aviso-ao-suporte";
import type { EventRow } from "@/lib/event-log/dispatcher";

const NOW = new Date("2026-09-18T14:00:00.000Z");
const ORG = "11111111-1111-4111-8111-111111111111";
const CASE = "22222222-2222-4222-8222-222222222222";
const CHANNEL = "55555555-5555-4555-8555-555555555555";
const DESTINATION = "+5531998966398";

const ROW: EventRow = {
  id: "66666666-6666-4666-8666-666666666666",
  organization_id: ORG,
  event_type: EVENTO_CASO_ABERTO,
  entity_kind: "agent_case",
  entity_id: CASE,
  payload: { case_id: CASE, conversation_id: "c", contact_id: "d", source: "agent" },
  metadata: {},
  consumed_by: [],
  attempts: 0,
  created_at: new Date(NOW.getTime() - 30_000).toISOString(),
};

function delivery(over: Record<string, unknown> = {}) {
  return {
    id: "77777777-7777-4777-8777-777777777777",
    organization_id: ORG,
    case_id: CASE,
    destino: DESTINATION,
    status: "pendente",
    tentativas: 0,
    erro_codigo: null,
    created_at: new Date(NOW.getTime() - 60_000).toISOString(),
    updated_at: new Date(NOW.getTime() - 60_000).toISOString(),
    ...over,
  };
}

function builds(existing: Record<string, unknown> | null) {
  const sent: string[] = [];
  const patches: Array<Record<string, unknown>> = [];
  const central: Array<Record<string, unknown>> = [];
  const deps: AvisoDeps = {
    clock: () => NOW,
    urlPublica: "https://crm.exemplo.com.br",
    origemDoDreno: () => "worker",
    audita: () => {},
    db: {
      async carregaConfig() {
        return {
          organization_id: ORG,
          channel_session_id: CHANNEL,
          telefone_destino: DESTINATION,
          destino_jid: null,
          ligado: true,
        } as never;
      },
      async carregaCaso() {
        return {
          id: CASE,
          organization_id: ORG,
          conversation_id: "c",
          kind: "financeiro",
          source: "agent",
          status: "awaiting_human",
          title: "t",
          summary: "s",
          blocker: "b",
        } as never;
      },
      async contatoAnonimizado() {
        return false;
      },
      async reivindicaEntrega(entry) {


        if (existing) return { criada: false, entrega: existing as never };
        return { criada: true, entrega: delivery({ destino: entry.destino }) as never };
      },
      async atualizaEntrega(org, idLocal, patch) {
        patches.push(patch as Record<string, unknown>);
      },
      async cancelaPendentesDoCaso() {
        return 0;
      },
      async carregaCanal() {
        return { id: CHANNEL, status: "WORKING", archived_at: null, aceitaMensagemLivre: true } as never;
      },
      async destinoEhDaPropriaOrganizacao() {
        return false;
      },
      async avisaNaCentral(e) {
        central.push(e as unknown as Record<string, unknown>);
      },
      async registraEventoDoCaso() {},
      async registraJidDoAviso() {},
      async nomeDoContato() {
        return "Maria";
      },
      async marcaDaOrganizacao() {
        return { nome: "Acme", idioma: "en" as const };
      },
    },
    transporte: {
      async configurado() {
        return true;
      },
      async resolveDestino(org, channel, tel) {
        return `${tel.replace(/\D/g, "")}@c.us`;
      },
      async envia(org, channel, to) {
        sent.push(to);
        return { externalId: "wamid.X" };
      },
    },
    pacing: {
      async decide() {
        return { liberado: true };
      },
      async registraEnvio() {},
    },
  };
  return { deps, enviados: sent, patches, central };
}

describe("warning idempotence", () => {
  it("first time: claim and send", async () => {
    const { deps, enviados: sent } = builds(null);
    const r = await aplicaAvisoDeCaso(deps, ROW);
    expect(r.status).toBe("ok");
    expect(sent).toHaveLength(1);
  });

  it("delivery already SENT → does not send again", async () => {
    const { deps, enviados: sent } = builds(delivery({ status: "enviado" }));
    const r = await aplicaAvisoDeCaso(deps, ROW);
    expect(r.status).toBe("skipped");
    expect(r.detail).toContain("ja_resolvido:enviado");
    expect(sent).toHaveLength(0);
  });

  it("delivery already CANCELED (the case closed before) → will not send again", async () => {
    const { deps, enviados: sent } = builds(delivery({ status: "cancelado", erro_codigo: "expirou" }));
    const r = await aplicaAvisoDeCaso(deps, ROW);
    expect(r.detail).toContain("ja_resolvido:cancelado");
    expect(sent).toHaveLength(0);
  });

  it("crash between transport and `enviado`: next round DOES NOT resend while claim is fresh", async () => {
    const { deps, enviados: sent } = builds(
      delivery({ updated_at: new Date(NOW.getTime() - 30_000).toISOString() }),
    );
    const r = await aplicaAvisoDeCaso(deps, ROW);
    expect(r.status).toBe("retry");
    expect(sent).toHaveLength(0);
  });

  it("OLD claim (another process died for good) → resume and send", async () => {
    const { deps, enviados: sent } = builds(
      delivery({ updated_at: new Date(NOW.getTime() - 10 * 60_000).toISOString() }),
    );
    const r = await aplicaAvisoDeCaso(deps, ROW);
    expect(r.status).toBe("ok");
    expect(sent).toHaveLength(1);
  });

  it("attempts beyond the absolute ceiling → DEFINITE failure with `indeterminado` and item in Central", async () => {
    const { deps, enviados: sent, patches, central } = builds(
      delivery({
        tentativas: TETO_ABSOLUTO_DE_TENTATIVAS,
        updated_at: new Date(NOW.getTime() - 10 * 60_000).toISOString(),
      }),
    );
    const r = await aplicaAvisoDeCaso(deps, ROW);
    expect(r.status).toBe("skipped");
    expect(sent).toHaveLength(0);
    expect(patches.at(-1)).toMatchObject({ status: "falhou", erro_codigo: "indeterminado" });
    expect(central).toHaveLength(1);
  });

  it("delivery over 24 hours becomes `cancelado: expirou` — and the Center says", async () => {
    const { deps, enviados: sent, patches, central } = builds(
      delivery({
        created_at: new Date(NOW.getTime() - VALIDADE_DA_ENTREGA_MS - 1000).toISOString(),
        updated_at: new Date(NOW.getTime() - 10 * 60_000).toISOString(),
      }),
    );
    const r = await aplicaAvisoDeCaso(deps, ROW);
    expect(r.status).toBe("skipped");
    expect(sent).toHaveLength(0);
    expect(patches.at(-1)).toMatchObject({ status: "cancelado", erro_codigo: "expirou" });
    expect(central).toHaveLength(1);
  });
});


describe("return requested in the same Case", () => {
  const updated = (id = "88888888-8888-4888-8888-888888888888"): EventRow => ({
    ...ROW, event_type: "ai.case_updated", payload: { ...ROW.payload, case_event_id: id, config_revision: "r1" },
  });
  it("the sent opening does not block the update; replay does not duplicate and second cycle warns", async () => {
    const { deps, enviados: sent } = builds(null);
    const saved = new Map<string, ReturnType<typeof delivery>>();
    saved.set("abertura", delivery({ status: "enviado" }));
    deps.db.carregaAtualizacao = async () => ({ info: "Test response", ask: "Pergunta de teste", contactId: "d", conversationId: "c" });
    deps.db.reivindicaEntrega = async e => {
      const key = e.caseEventId ?? "abertura";
      if (saved.has(key)) return { criada: false, entrega: saved.get(key)! };
      const newValue = delivery({ id: key }); saved.set(key, newValue); return { criada: true, entrega: newValue };
    };
    deps.db.atualizaEntrega = async (org,id,patch) => { Object.assign(saved.get(id)!, patch); };
    expect((await aplicaAvisoDeCaso(deps, ROW)).detail).toBe("ja_resolvido:enviado");
    expect((await aplicaAvisoDeCaso(deps, updated())).status).toBe("ok");
    expect((await aplicaAvisoDeCaso(deps, updated())).detail).toBe("ja_resolvido:enviado");
    expect((await aplicaAvisoDeCaso(deps, updated("99999999-9999-4999-8999-999999999999"))).status).toBe("ok");
    expect(sent).toHaveLength(2);
    expect(saved.get("abertura")?.status).toBe("enviado");
  });
  it("cycle exceeded does not claim or send", async () => {
    const { deps, enviados: sent } = builds(null);
    deps.db.carregaAtualizacao = async () => null;
    deps.db.reivindicaEntrega = async () => { throw new Error("não deve reivindicar"); };
    expect((await aplicaAvisoDeCaso(deps, updated())).detail).toBe("atualizacao_superada");
    expect(sent).toHaveLength(0);
  });
  it("change during preparation cancels delivery before transportation", async () => {
    const { deps, enviados: sent, patches } = builds(null);
    let readings = 0;
    deps.db.carregaAtualizacao = async () => ++readings === 1 ? { info: "Reply", ask: "Question", contactId: "d", conversationId: "c" } : null;
    expect((await aplicaAvisoDeCaso(deps, updated())).detail).toBe("envio_superado");
    expect(sent).toHaveLength(0);
    expect(patches.at(-1)).toMatchObject({status:"cancelado"});
  });
  it("return without factual identity does not produce warning", async () => {
    const { deps, enviados: sent } = builds(null);
    expect((await aplicaAvisoDeCaso(deps, { ...ROW, event_type: "ai.case_updated" })).detail).toBe("atualizacao_sem_vinculo");
    expect(sent).toHaveLength(0);
  });
});


it("resuming the lease does not reset the delivery attempt ceiling", async () => {
  const { deps, enviados: sent, patches } = builds(null);
  deps.db.reivindicaEntrega = async () => ({ criada: false, reivindicada: true, entrega: delivery({ tentativas: TETO_ABSOLUTO_DE_TENTATIVAS, updated_at: NOW.toISOString() }) });
  expect((await aplicaAvisoDeCaso(deps, ROW)).detail).toContain("indeterminado");
  expect(sent).toHaveLength(0);
  expect(patches.at(-1)).toMatchObject({ status: "falhou" });
});
it("the expired update cancels its own delivery with visible reason", async () => {
  const { deps, enviados: sent } = builds(null);
  const cancelled: unknown[][] = [];
  deps.db.cancelaAtualizacao = async (...args) => { cancelled.push(args); };
  const id="88888888-8888-4888-8888-888888888888";
  expect((await aplicaAvisoDeCaso(deps, { ...ROW, event_type:"ai.case_updated", created_at:"2000-01-01T00:00:00.000Z",payload:{...ROW.payload,case_event_id:id,config_revision:"r1"} })).detail).toBe("evento_velho");
  expect(cancelled).toEqual([[ORG,CASE,id,"expirou"]]);
  expect(sent).toHaveLength(0);
});
it("factual identity cannot be exchanged for the event charge", async () => {
  const { deps, enviados: sent } = builds(null);
  deps.db.carregaAtualizacao = async () => ({info:"Reply",ask:"Question",contactId:"outro",conversationId:"c"});
  expect((await aplicaAvisoDeCaso(deps,{...ROW,event_type:"ai.case_updated",payload:{...ROW.payload,case_event_id:"88888888-8888-4888-8888-888888888888",config_revision:"r1"}})).detail).toBe("atualizacao_superada");
  expect(sent).toHaveLength(0);
});
