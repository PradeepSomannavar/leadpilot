import { afterEach, describe, expect, it, vi } from "vitest";

import {
  EVENTO_CASO_ABERTO,
  EVENTO_CASO_FECHADO,
  IDADE_MAXIMA_DO_EVENTO_MS,
  aplicaAvisoDeCaso,
  type AvisoDeps,
} from "@/lib/escalacao/aviso-ao-suporte";
import type { EventRow } from "@/lib/event-log/dispatcher";

const NOW = new Date("2026-09-18T02:30:00.000Z");
const ORG = "11111111-1111-4111-8111-111111111111";
const CASE = "22222222-2222-4222-8222-222222222222";
const CONVERSATION = "33333333-3333-4333-8333-333333333333";
const CONTACT = "44444444-4444-4444-8444-444444444444";
const CHANNEL = "55555555-5555-4555-8555-555555555555";

function event(over: Partial<EventRow> = {}): EventRow {
  return {
    id: "66666666-6666-4666-8666-666666666666",
    organization_id: ORG,
    event_type: EVENTO_CASO_ABERTO,
    entity_kind: "agent_case",
    entity_id: CASE,
    payload: { case_id: CASE, conversation_id: CONVERSATION, contact_id: CONTACT, source: "agent" },
    metadata: {},
    consumed_by: [],
    attempts: 0,
    created_at: new Date(NOW.getTime() - 60_000).toISOString(),
    ...over,
  };
}

interface State {
  cfg: Record<string, unknown> | null;
  caso: Record<string, unknown> | null;
  canal: Record<string, unknown> | null;
  anonimizado: boolean;

  destinoEhDaPropriaOrg: boolean;
  entregaExistente: Record<string, unknown> | null;
  patches: Array<Record<string, unknown>>;
  central: Array<Record<string, unknown>>;
  eventosDoCaso: Array<Record<string, unknown>>;
  enviados: Array<{ to: string; body: string }>;
  ledger: number;
  jids: string[];
  auditorias: string[];
  canceladas: number;
}

function builds(over: Partial<State> = {}, deps: Partial<AvisoDeps> = {}) {
  const e: State = {
    cfg: {
      organization_id: ORG,
      channel_session_id: CHANNEL,
      telefone_destino: "+5531998966398",
      destino_jid: null,
      ligado: true,
    },
    caso: {
      id: CASE,
      organization_id: ORG,
      conversation_id: CONVERSATION,
      kind: "financeiro",
      source: "agent",
      status: "awaiting_human",
      title: "Desconto acima da política",
      summary: "15% no plano anual",
      blocker: "a política permite até 10%",
    },
    canal: { id: CHANNEL, status: "WORKING", archived_at: null, aceitaMensagemLivre: true },
    anonimizado: false,
    destinoEhDaPropriaOrg: false,
    entregaExistente: null,
    patches: [],
    central: [],
    eventosDoCaso: [],
    enviados: [],
    ledger: 0,
    jids: [],
    auditorias: [],
    canceladas: 0,
    ...over,
  };

  const base: AvisoDeps = {
    clock: () => NOW,
    urlPublica: "https://crm.exemplo.com.br",
    origemDoDreno: () => "worker",
    audita: (entry) => {
      e.auditorias.push(entry.action);
    },
    db: {
      async carregaConfig() {
        return e.cfg as never;
      },
      async carregaCaso() {
        return e.caso as never;
      },
      async contatoAnonimizado() {
        return e.anonimizado;
      },
      async reivindicaEntrega(entry) {
        if (e.entregaExistente) return { criada: false, entrega: e.entregaExistente as never };
        const newValue = {
          id: "77777777-7777-4777-8777-777777777777",
          organization_id: entry.organizationId,
          case_id: entry.caseId,
          destino: entry.destino,
          status: "pendente",
          tentativas: 0,
          created_at: NOW.toISOString(),
          updated_at: NOW.toISOString(),
        };
        e.entregaExistente = newValue;
        return { criada: true, entrega: newValue as never };
      },
      async atualizaEntrega(orgLocal, id, patch) {
        e.patches.push(patch as Record<string, unknown>);
      },
      async cancelaPendentesDoCaso() {
        return e.canceladas;
      },
      async carregaCanal() {
        return e.canal as never;
      },
      async destinoEhDaPropriaOrganizacao() {
        return e.destinoEhDaPropriaOrg;
      },
      async avisaNaCentral(entry) {
        e.central.push(entry as unknown as Record<string, unknown>);
      },
      async registraEventoDoCaso(entry) {
        e.eventosDoCaso.push(entry as unknown as Record<string, unknown>);
      },
      async registraJidDoAviso(orgLocal, jid) {
        e.jids.push(jid);
      },
      async nomeDoContato() {
        return "Maria Aparecida";
      },
      async marcaDaOrganizacao() {
        return { nome: "Acme CRM", idioma: "en" as const };
      },
    },
    transporte: {
      async configurado() {
        return true;
      },
      async resolveDestino(orgLocal, channel, phone) {
        return `${phone.replace(/\D/g, "")}@c.us`;
      },
      async envia(orgLocal, channel, to, body) {
        e.enviados.push({ to, body });
        return { externalId: "wamid.ABC" };
      },
    },
    pacing: {
      async decide() {
        return { liberado: true };
      },
      async registraEnvio() {
        e.ledger += 1;
      },
    },
    ...deps,
  };
  return { estado: e, deps: base };
}

afterEach(() => {
  vi.restoreAllMocks();
});

describe("notice to support — no outcome is `error`", () => {
  it("event of another type exits `skipped`", async () => {
    const { deps } = builds();
    const r = await aplicaAvisoDeCaso(deps, event({ event_type: "message.received" }));
    expect(r.status).toBe("skipped");
  });

  it("without configuration (the path of ALL installation that never turned on) comes out `skipped`", async () => {
    const { deps, estado: state } = builds({ cfg: null });
    const r = await aplicaAvisoDeCaso(deps, event());
    expect(r.status).toBe("skipped");
    expect(r.detail).toContain("sem_configuracao");
    expect(state.enviados).toHaveLength(0);
  });

  it("Off configuration leaves `skipped`, without touching the network", async () => {
    const { deps, estado: state } = builds({ cfg: { channel_session_id: CHANNEL, telefone_destino: "+5531998966398", ligado: false } });
    const r = await aplicaAvisoDeCaso(deps, event());
    expect(r.status).toBe("skipped");
    expect(state.enviados).toHaveLength(0);
  });

  it("no path returns `error` — world states scan", async () => {
    const mundos: Array<Partial<State>> = [
      { cfg: null },
      { caso: null },
      { caso: { id: CASE, organization_id: ORG, source: "mcp_externo", status: "awaiting_human" } },
      { caso: { id: CASE, organization_id: ORG, source: "agent", status: "resolved" } },
      { canal: null },
      { canal: { id: CHANNEL, status: "WORKING", archived_at: new Date().toISOString(), aceitaMensagemLivre: true } },
      { canal: { id: CHANNEL, status: "WORKING", archived_at: null, aceitaMensagemLivre: false } },
      { canal: { id: CHANNEL, status: "STOPPED", archived_at: null, aceitaMensagemLivre: true } },
      { anonimizado: true },
      { destinoEhDaPropriaOrg: true },
    ];
    for (const world of mundos) {
      const { deps } = builds(world);
      const r = await aplicaAvisoDeCaso(deps, event());
      expect(r.status, JSON.stringify(world)).not.toBe("error");
    }
  });
});

describe("notice to support — which prevents shipping", () => {
  it("the destination is now an organization number again → DOES NOT send, and is registered", async () => {
    const { deps, estado: state } = builds({ destinoEhDaPropriaOrg: true });
    const r = await aplicaAvisoDeCaso(deps, event());

    expect(r.status).toBe("skipped");
    expect(r.detail).toContain("destino_da_propria_organizacao");
    expect(state.enviados, "o aviso saiu para um número da própria organização").toHaveLength(0);

    expect(state.patches.at(-1)).toMatchObject({
      status: "falhou",
      erro_codigo: "destino_da_propria_organizacao",
    });

    expect(state.central).toHaveLength(1);
  });

  it("the destiny of FORA continues to send — the positive control of the new guard", async () => {


    const { deps, estado: state } = builds();
    const r = await aplicaAvisoDeCaso(deps, event());
    expect(r.status).toBe("ok");
    expect(state.enviados).toHaveLength(1);
  });

  it("closed case between event and drain → does not send", async () => {
    const { deps, estado: state } = builds({
      caso: { id: CASE, organization_id: ORG, source: "agent", status: "resolved", conversation_id: CONVERSATION },
    });
    const r = await aplicaAvisoDeCaso(deps, event());
    expect(r.detail).toContain("caso_fechado");
    expect(state.enviados).toHaveLength(0);
  });

  it("origin other than the engine → does not send", async () => {
    const { deps, estado: state } = builds({
      caso: { id: CASE, organization_id: ORG, source: "mcp_externo", status: "awaiting_human", conversation_id: CONVERSATION },
    });
    const r = await aplicaAvisoDeCaso(deps, event());
    expect(r.detail).toContain("origem_nao_aceita");
    expect(state.enviados).toHaveLength(0);
  });

  it("event older than ceiling → discarded, and discard APPEARS", async () => {
    const { deps, estado: state } = builds();
    const old = event({
      created_at: new Date(NOW.getTime() - IDADE_MAXIMA_DO_EVENTO_MS - 1000).toISOString(),
    });
    const r = await aplicaAvisoDeCaso(deps, old);
    expect(r.status).toBe("skipped");
    expect(r.detail).toContain("evento_velho");
    expect(state.enviados).toHaveLength(0);
  });

  it("WITHOUT event `created_at` is not discarded — OPEN information failure", async () => {
    const { deps, estado: state } = builds();
    const withoutDate = event();
    delete (withoutDate as { created_at?: string }).created_at;
    await aplicaAvisoDeCaso(deps, withoutDate);
    expect(state.enviados).toHaveLength(1);
  });

  it("anonymized holder → cancels delivery and DOES NOT open item in Central", async () => {
    const { deps, estado: state } = builds({ anonimizado: true });
    const r = await aplicaAvisoDeCaso(deps, event());
    expect(state.enviados).toHaveLength(0);
    expect(state.central).toHaveLength(0);
    expect(state.patches.at(-1)).toMatchObject({
      status: "cancelado",
      erro_codigo: "titular_anonimizado",
    });
    expect(r.status).toBe("skipped");
  });

  it("installation without public address → delivery fails instead of sending a notice without a link", async () => {
    const { deps, estado: state } = builds({}, { urlPublica: "http://localhost:3000" });
    await aplicaAvisoDeCaso(deps, event());
    expect(state.enviados).toHaveLength(0);
    expect(state.patches.at(-1)).toMatchObject({
      status: "falhou",
      erro_codigo: "sem_endereco_publico",
    });
    expect(state.central).toHaveLength(1);
  });

  it("channel that does not send free text fails with its own code", async () => {
    const { deps, estado: state } = builds({
      canal: { id: CHANNEL, status: "WORKING", archived_at: null, aceitaMensagemLivre: false },
    });
    await aplicaAvisoDeCaso(deps, event());
    expect(state.patches.at(-1)).toMatchObject({ erro_codigo: "canal_nao_aceita_aviso_livre" });
  });

  describe("channel that only sends model, with the approved model chosen (migration 9094)", () => {
    const TEMPLATE_ID = "88888888-8888-4888-8888-888888888888";
    const TEMPLATE = { id: TEMPLATE_ID, name: "aviso_da_equipe", language: "pt_BR", chave: "1", corpo: "Aviso: {{1}}" };
    const ONLY_TEMPLATE = { id: CHANNEL, status: "WORKING", archived_at: null, aceitaMensagemLivre: false };
    const CFG = {
      organization_id: ORG,
      channel_session_id: CHANNEL,
      telefone_destino: "+5531998966398",
      destino_jid: null,
      ligado: true,
      modelo_id: TEMPLATE_ID,
    };

    function withTemplate(template: typeof TEMPLATE | null | "indeterminado") {
      const mounted = builds({ canal: ONLY_TEMPLATE, cfg: CFG });
      const calls: Array<{ org: string; canal: string; modeloId: string }> = [];
      const options: unknown[] = [];
      mounted.deps.db.carregaModeloDoAviso = async (org, channelLocal, templateId) => {
        calls.push({ org, canal: channelLocal, modeloId: templateId });
        if (template === "indeterminado") return { ok: false, motivo: "indeterminado" };
        return template ? { ok: true, modelo: template } : { ok: false, motivo: "nao_aprovado" };
      };
      mounted.deps.transporte.envia = async (orgLocal, channel, to, body, op) => {
        mounted.estado.enviados.push({ to, body });
        options.push(op);
        return { externalId: "modelo.ABC" };
      };
      return { ...mounted, chamadas: calls, opcoes: options };
    }

    it("shipped INSIDE the model, checked upon shipping", async () => {
      const { deps, estado: state, chamadas: calls, opcoes: options } = withTemplate(TEMPLATE);
      const r = await aplicaAvisoDeCaso(deps, event());
      expect(r.status).toBe("ok");
      expect(calls).toEqual([{ org: ORG, canal: CHANNEL, modeloId: TEMPLATE_ID }]);
      expect(state.enviados).toHaveLength(1);
      expect(options).toEqual([{ modelo: TEMPLATE }]);
      expect(state.patches.at(-1)).toMatchObject({ status: "enviado", external_id: "modelo.ABC" });
    });

    it("the model that no longer serves condemns with the usual code — and does not send", async () => {
      const { deps, estado: state } = withTemplate(null);
      await aplicaAvisoDeCaso(deps, event());
      expect(state.enviados).toHaveLength(0);
      expect(state.patches.at(-1)).toMatchObject({ erro_codigo: "canal_nao_aceita_aviso_livre" });
    });

    it("reading the model that FAILED comes back later — does not condemn the warning", async () => {
      const { deps, estado: state } = withTemplate("indeterminado");
      const r = await aplicaAvisoDeCaso(deps, event());
      expect(r.status).toBe("retry");
      expect(state.enviados).toHaveLength(0);
      expect(state.patches.at(-1)).toMatchObject({ erro_codigo: "indeterminado" });
      expect(state.patches.at(-1)).not.toHaveProperty("status");
    });

    it("in `responsavel` mode (#3803) the model sends the warning to the cell phone of the person answering the phone", async () => {


      const VENDEDOR = "77777777-7777-4777-8777-777777777777";
      const mounted = builds({ canal: ONLY_TEMPLATE, cfg: { ...CFG, destino_modo: "responsavel" } });
      const options: unknown[] = [];
      mounted.deps.db.carregaModeloDoAviso = async () => ({ ok: true, modelo: TEMPLATE });
      mounted.deps.db.carregaMundoDoAviso = async () => ({
        conversa: { assigned_to_user_id: VENDEDOR, assignee_kind: "human" },
        negocio: null,
        contato: null,
        whatsapps: new Map([[VENDEDOR, "+5531988881111"]]),
      });
      mounted.deps.transporte.envia = async (orgLocal, channel, to, body, op) => {
        mounted.estado.enviados.push({ to, body });
        options.push(op);
        return { externalId: "modelo.DEF" };
      };
      const r = await aplicaAvisoDeCaso(mounted.deps, event());
      expect(r.status).toBe("ok");
      expect(mounted.estado.enviados.map((e) => e.to)).toEqual(["5531988881111@c.us"]);
      expect(options).toEqual([{ modelo: TEMPLATE }]);
    });

    it("free text channel NEVER consults or uses the model, even recorded", async () => {
      const mounted = builds({ cfg: CFG });
      let consulted = false;
      const options: unknown[] = [];
      mounted.deps.db.carregaModeloDoAviso = async () => {
        consulted = true;
        return { ok: true, modelo: TEMPLATE };
      };
      mounted.deps.transporte.envia = async (orgLocal, channel, to, body, ...rest) => {
        mounted.estado.enviados.push({ to, body });
        options.push(rest.length);
        return { externalId: "wamid.ABC" };
      };
      await aplicaAvisoDeCaso(mounted.deps, event());
      expect(consulted).toBe(false);
      expect(mounted.estado.enviados).toHaveLength(1);

      expect(options).toEqual([0]);
    });
  });

  it("channel PAUSED by the operator does not send: fails with its own code and notifies the Central (#2318)", async () => {
    const { deps, estado: state } = builds({
      canal: { id: CHANNEL, status: "WORKING", archived_at: null, aceitaMensagemLivre: true, desativado: true },
    });
    await aplicaAvisoDeCaso(deps, event());
    expect(state.enviados).toHaveLength(0);
    expect(state.patches.at(-1)).toMatchObject({ status: "falhou", erro_codigo: "canal_desativado" });
    expect(state.central).toHaveLength(1);
  });

  it("channel off the air is RETRY, it doesn't fail — it comes back on its own", async () => {
    const { deps, estado: state } = builds({
      canal: { id: CHANNEL, status: "STOPPED", archived_at: null, aceitaMensagemLivre: true },
    });
    const r = await aplicaAvisoDeCaso(deps, event());
    expect(r.status).toBe("retry");
    expect(r.retry_at).toBeTruthy();
    expect(state.enviados).toHaveLength(0);
  });

  it("channel off air due to too many attempts becomes a definitive failure", async () => {
    const { deps, estado: state } = builds({
      canal: { id: CHANNEL, status: "STOPPED", archived_at: null, aceitaMensagemLivre: true },
      entregaExistente: {
        id: "77777777-7777-4777-8777-777777777777",
        organization_id: ORG,
        case_id: CASE,
        destino: "+5531998966398",
        status: "pendente",
        tentativas: 6,
        created_at: new Date(NOW.getTime() - 60_000).toISOString(),
        updated_at: new Date(NOW.getTime() - 10 * 60_000).toISOString(),
      },
    });
    const r = await aplicaAvisoDeCaso(deps, event());
    expect(r.status).toBe("skipped");
    expect(state.patches.at(-1)).toMatchObject({
      status: "falhou",
      erro_codigo: "canal_desconectado",
    });
    expect(state.central).toHaveLength(1);
  });
});

describe("notice to support — the time window does NOT hold the notice (owner's decision)", () => {
  it("23:30 in the tenant's zone: the warning LEAVES", async () => {


    const { deps, estado: state } = builds();
    const r = await aplicaAvisoDeCaso(deps, event());
    expect(r.status).toBe("ok");
    expect(state.enviados).toHaveLength(1);
  });

  it("the spacing between messages CONTINUES to be valid, and becomes retry_at — not sleep", async () => {
    const releasesIn = new Date(NOW.getTime() + 1200);
    const { deps, estado: state } = builds(
      {},
      {
        pacing: {
          async decide() {
            return { liberado: false, motivo: "espacamento" as const, liberaEm: releasesIn };
          },
          async registraEnvio() {},
        },
      },
    );
    const wait = vi.spyOn(globalThis, "setTimeout");
    const r = await aplicaAvisoDeCaso(deps, event());
    expect(r.status).toBe("retry");
    expect(r.retry_at).toBe(releasesIn.toISOString());
    expect(state.enviados).toHaveLength(0);
    expect(wait).not.toHaveBeenCalled();
  });

  it("daily ceiling of the number records the OWN code — it does not become generic `expirou`", async () => {
    const releasesIn = new Date(NOW.getTime() + 3600_000);
    const { deps, estado: state } = builds(
      {},
      {
        pacing: {
          async decide() {
            return { liberado: false, motivo: "teto_diario" as const, liberaEm: releasesIn };
          },
          async registraEnvio() {},
        },
      },
    );
    const r = await aplicaAvisoDeCaso(deps, event());
    expect(r.status).toBe("retry");
    expect(state.patches.at(-1)).toMatchObject({ erro_codigo: "teto_diario_do_numero" });
  });
});

describe("notice to support — the drain within the request does not touch the network", () => {
  it("defer instead of sending, and the event continues `pending` without wasting attempt", async () => {
    const { deps, estado: state } = builds({}, { origemDoDreno: () => "request" });
    const r = await aplicaAvisoDeCaso(deps, event());
    expect(r.status).toBe("retry");
    expect(state.enviados).toHaveLength(0);

    expect(state.patches).toHaveLength(0);
  });
});

describe("notice to support — submission successful", () => {
  it("records the delivery, counts it in the ledger, records the JID, marks the timeline and audits", async () => {
    const { deps, estado: state } = builds();
    const r = await aplicaAvisoDeCaso(deps, event());

    expect(r.status).toBe("ok");
    expect(state.enviados[0]?.to).toBe("5531998966398@c.us");
    expect(state.enviados[0]?.body).toContain("Acme CRM");
    expect(state.enviados[0]?.body).toContain("Client: Maria");
    expect(state.patches.at(-1)).toMatchObject({ status: "enviado", external_id: "wamid.ABC" });
    expect(state.patches.at(-1)?.corpo_hash).toEqual(expect.any(String));
    expect(state.ledger).toBe(1);
    expect(state.jids).toEqual(["5531998966398@c.us"]);
    expect(state.eventosDoCaso[0]).toMatchObject({ kind: "alert_sent", actorKind: "system" });
    expect(state.auditorias).toContain("ai.case_alert_sent");
  });

  it("the BODY of the notice is never saved — only the cryptographic summary of it", async () => {
    const { deps, estado: state } = builds();
    await aplicaAvisoDeCaso(deps, event());
    const patch = state.patches.at(-1) as Record<string, unknown>;
    for (const value of Object.values(patch)) {
      if (typeof value === "string") expect(value).not.toContain("Desconto acima da política");
    }
  });

  it("destination that the transport does not know how to address fails with its own code", async () => {
    const { deps, estado: state } = builds({}, {
      transporte: {
        async configurado() {
          return true;
        },
        async resolveDestino() {
          return null;
        },
        async envia() {
          throw new Error("não devia chegar aqui");
        },
      },
    });
    await aplicaAvisoDeCaso(deps, event());
    expect(state.patches.at(-1)).toMatchObject({ erro_codigo: "destino_invalido" });
  });
});

describe("notice to support — the loop closes when the case closes", () => {
  it("`ai.case_closed` cancels pending deliveries for that case", async () => {
    const { deps } = builds({ canceladas: 2 });
    const r = await aplicaAvisoDeCaso(deps, event({ event_type: EVENTO_CASO_FECHADO }));
    expect(r.status).toBe("ok");
    expect(r.detail).toContain("2");
  });

  it("closing with nothing pending exits `skipped`, not `error`", async () => {
    const { deps } = builds({ canceladas: 0 });
    const r = await aplicaAvisoDeCaso(deps, event({ event_type: EVENTO_CASO_FECHADO }));
    expect(r.status).toBe("skipped");
  });
});

describe("notice to support — REPLY/ASK only for company number (#3803)", () => {
  const VENDEDOR = "88888888-8888-4888-8888-888888888888";
  const PHONE_OF_VENDEDOR = "+5531988881111";

  function withAnswer(destinationModo: "fixo" | "responsavel") {
    const { deps, estado: state } = builds({
      cfg: {
        organization_id: ORG,
        channel_session_id: CHANNEL,
        telefone_destino: "+5531998966398",
        destino_jid: null,
        ligado: true,
        resposta_whatsapp_habilitada: true,
        destino_modo: destinationModo,
      },
    });
    deps.db.carregaMundoDoAviso = async () => ({
      conversa: { assigned_to_user_id: VENDEDOR, assignee_kind: "human" },
      negocio: null,
      contato: null,
      whatsapps: new Map([[VENDEDOR, PHONE_OF_VENDEDOR]]),
    });
    return { deps, estado: state };
  }

  it("Notice to the seller does NOT teach the command, and says to open the link", async () => {
    const { deps, estado: state } = withAnswer("responsavel");
    const r = await aplicaAvisoDeCaso(deps, event());
    expect(r.status).toBe("ok");
    expect(state.enviados).toHaveLength(1);
    expect(state.enviados[0]?.to).toBe("5531988881111@c.us");
    expect(state.enviados[0]?.body).not.toContain("RESPONDER");
    expect(state.enviados[0]?.body).toContain("Replying here doesn't reach the client — open the link to reply.");
  });

  it("notice for company number continues teaching command", async () => {
    const { deps, estado: state } = withAnswer("fixo");
    const r = await aplicaAvisoDeCaso(deps, event());
    expect(r.status).toBe("ok");
    expect(state.enviados[0]?.to).toBe("5531998966398@c.us");
    expect(state.enviados[0]?.body).toContain(`RESPONDER ${CASE}`);
  });

  describe("in the client response notice (migration 9240)", () => {
    const ANSWER = "99999999-9999-4999-8999-999999999999";
    const returnValue = () =>
      event({
        event_type: "ai.case_updated",
        payload: {
          case_id: CASE,
          conversation_id: CONVERSATION,
          contact_id: CONTACT,
          case_event_id: ANSWER,
          config_revision: "r1",
        },
      });
    function withReturn(destinationModo: "fixo" | "responsavel") {
      const mounted = withAnswer(destinationModo);
      const reivindicadas: Array<{ destino: string; caseEventId?: string }> = [];
      const claims = mounted.deps.db.reivindicaEntrega;
      mounted.deps.db.reivindicaEntrega = async (e) => {
        reivindicadas.push(e);
        return claims(e);
      };
      mounted.deps.db.carregaAtualizacao = async () => ({
        info: "Prefiro a segunda opção",
        ask: "Qual opção?",
        contactId: CONTACT,
        conversationId: CONVERSATION,
      });
      return { ...mounted, reivindicadas };
    }

    it("goes to the cell phone of the person responsible, without teaching command, and the delivery is born with the response id", async () => {
      const { deps, estado: state, reivindicadas } = withReturn("responsavel");
      expect((await aplicaAvisoDeCaso(deps, returnValue())).status).toBe("ok");
      expect(reivindicadas).toMatchObject([{ destino: PHONE_OF_VENDEDOR, caseEventId: ANSWER }]);
      expect(state.enviados[0]?.to).toBe("5531988881111@c.us");
      expect(state.enviados[0]?.body).toContain("Prefiro a segunda opção");
      expect(state.enviados[0]?.body).not.toContain("RESPONDER");
      expect(state.enviados[0]?.body).not.toContain("ATUALIZACAO");
      expect(state.enviados[0]?.body).toContain("Replying here doesn't reach the client — open the link to reply.");
    });

    it("without a person in charge with a number, goes back to the company number and teaches the command tied to the response", async () => {
      const { deps, estado: state } = withReturn("responsavel");
      deps.db.carregaMundoDoAviso = async () => ({
        conversa: { assigned_to_user_id: null, assignee_kind: null },
        negocio: null,
        contato: null,
        whatsapps: new Map(),
      });
      expect((await aplicaAvisoDeCaso(deps, returnValue())).status).toBe("ok");
      expect(state.enviados[0]?.to).toBe("5531998966398@c.us");
      expect(state.enviados[0]?.body).toContain(`RESPONDER ${CASE} ATUALIZACAO ${ANSWER}`);
    });

    it("in fixed mode go to the company number with the command attached to the answer", async () => {
      const { deps, estado: state } = withReturn("fixo");
      expect((await aplicaAvisoDeCaso(deps, returnValue())).status).toBe("ok");
      expect(state.enviados[0]?.to).toBe("5531998966398@c.us");
      expect(state.enviados[0]?.body).toContain(`PERGUNTAR ${CASE} ATUALIZACAO ${ANSWER}`);
    });

    it("destination changed during preparation cancels delivery before network", async () => {
      const { deps, estado: state } = withReturn("responsavel");
      const world = deps.db.carregaMundoDoAviso!;
      let readings = 0;
      deps.db.carregaMundoDoAviso = async (e) =>
        ++readings === 1
          ? world(e)
          : {
              conversa: { assigned_to_user_id: null, assignee_kind: null },
              negocio: null,
              contato: null,
              whatsapps: new Map(),
            };
      expect((await aplicaAvisoDeCaso(deps, returnValue())).detail).toBe("envio_superado");
      expect(state.enviados).toHaveLength(0);
    });
  });
});
