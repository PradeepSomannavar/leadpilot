
import type { SupabaseClient } from "@supabase/supabase-js";
import { createHash } from "node:crypto";

import { canalDesativado } from "@/lib/channels/desativado";
import { phoneLookupVariants } from "@/lib/channels/phone-variants";
import type { EventRow } from "@/lib/event-log/dispatcher";
import type { Idioma } from "@/lib/i18n/idiomas";
import { logger } from "@/lib/logger";

import type { DestinoDoAviso } from "./destino-do-aviso";
import { resolveDestinoDoEnvio, type MundoDoAviso } from "./membros-do-aviso";
import type { AvaliacaoDoModelo, ModeloDoAviso } from "./modelo-do-aviso";
import { montarAvisoDeCaso } from "./texto-do-aviso";
import { linkDoCaso, urlPublicaUsavel } from "./url-publica";
import {
  FRASE_DO_ERRO_DO_AVISO,
  type ErroDaEntregaDeAviso,
  type StatusDaEntregaDeAviso,
} from "./vocabulario-do-aviso";


export const EVENTO_CASO_ABERTO = "ai.case_opened";
export const EVENTO_CASO_FECHADO = "ai.case_closed";
export const EVENTO_CASO_ATUALIZADO = "ai.case_updated";


export const IDADE_MAXIMA_DO_EVENTO_MS = 30 * 60 * 1000;


export const VALIDADE_DA_ENTREGA_MS = 24 * 60 * 60 * 1000;


export const JANELA_DE_REIVINDICACAO_MS = 2 * 60 * 1000;


export const TETO_DE_TENTATIVAS_DO_CANAL = 6;

export const TETO_DE_TENTATIVAS_DE_ENVIO = 3;

export const TETO_ABSOLUTO_DE_TENTATIVAS = 10;


export const ADIAMENTO_DO_DRENO_EM_REQUEST_MS = 15 * 1000;

export const ADIAMENTO_DO_CANAL_MS = 5 * 60 * 1000;


const ORIGINS_ACCEPTED = new Set(["agent", "guardrail_autofallback"]);

const STATUS_OPEN = new Set(["awaiting_human", "awaiting_lead"]);

export interface ConfigDoAviso {
  organization_id: string;
  channel_session_id: string | null;
  telefone_destino: string;
  destino_jid: string | null;
  ligado: boolean;
  resposta_whatsapp_habilitada: boolean;

  destino_modo?: string | null;

  modelo_id?: string | null;
}

export interface CasoDoAviso {
  id: string;
  organization_id: string;
  conversation_id: string | null;
  kind: string | null;
  source: string | null;
  status: string;
  title: string | null;
  summary: string | null;
  blocker: string | null;
}

export interface EntregaDoAviso {
  id: string;
  organization_id: string;
  case_id: string;
  destino: string;
  status: StatusDaEntregaDeAviso | string;
  tentativas: number;
  created_at: string;
  updated_at: string;
}

export interface CanalDoAviso {
  id: string;
  status: string;
  archived_at: string | null;

  aceitaMensagemLivre: boolean;

  desativado?: boolean;
}

export interface PatchDaEntrega {
  status?: StatusDaEntregaDeAviso;
  tentativas?: number;
  erro_codigo?: ErroDaEntregaDeAviso | null;
  erro_detalhe?: string | null;
  external_id?: string | null;
  corpo_hash?: string | null;
  enviado_em?: string | null;
}

export interface AvisoDb {
  carregaConfig(orgId: string): Promise<ConfigDoAviso | null>;
  cancelaAtualizacao?(orgId: string, caseId: string, eventId: string, errorLocal?: ErroDaEntregaDeAviso): Promise<void>;
  /** Relê o fato/ciclo/configuração/fronteira canônicos; nunca usa texto do payload. */
  carregaAtualizacao?(orgId: string, caseId: string, eventId: string, configRevision: string): Promise<{ info: string; ask: string; contactId: string; conversationId: string } | null>;
  carregaCaso(orgId: string, caseId: string): Promise<CasoDoAviso | null>;
  contatoAnonimizado(orgId: string, contactId: string): Promise<boolean>;

  reivindicaEntrega(input: {
    organizationId: string;
    caseId: string;
    destino: string;
    channelSessionId: string | null;
    caseEventId?: string;
  }): Promise<{ criada: boolean; reivindicada?: boolean; entrega: EntregaDoAviso | null }>;
  atualizaEntrega(orgId: string, deliveryId: string, patch: PatchDaEntrega): Promise<void>;

  cancelaPendentesDoCaso(orgId: string, caseId: string): Promise<number>;
  carregaCanal(orgId: string, channelSessionId: string): Promise<CanalDoAviso | null>;

  destinoEhDaPropriaOrganizacao(orgId: string, phone: string): Promise<boolean>;

  carregaMundoDoAviso?(inputLocal: {
    organizationId: string;
    conversationId: string | null;
    contactId: string | null;
  }): Promise<MundoDoAviso>;
  avisaNaCentral(inputLocal2: {
    organizationId: string;
    caseId: string;
    titulo: string;
    corpo: string;
  }): Promise<void>;
  registraEventoDoCaso(inputLocal3: {
    organizationId: string;
    caseId: string;
    kind: "alert_sent";
    actorKind: "system";
    metadata: Record<string, unknown>;
  }): Promise<void>;
  registraJidDoAviso(orgId: string, jid: string): Promise<void>;
  nomeDoContato(orgId: string, contactId: string): Promise<string | null>;
  marcaDaOrganizacao(orgId: string): Promise<{ nome: string; idioma: Idioma }>;

  carregaModeloDoAviso?(
    orgId: string,
    channelSessionId: string,
    modelId: string,
  ): Promise<AvaliacaoDoModelo>;
}


export interface TransporteDoAviso {
  configurado(organizationId: string, channel: CanalDoAviso): Promise<boolean>;

  resolveDestino(
    organizationId: string,
    channelLocal: CanalDoAviso,
    phoneLocal: string,
  ): Promise<string | null>;

  envia(
    organizationId: string,
    channelLocal2: CanalDoAviso,
    to: string,
    body: string,
    options?: OpcoesDoEnvioDoAviso,
  ): Promise<{ externalId: string | null }>;
}


export interface OpcoesDoEnvioDoAviso {
  modelo?: ModeloDoAviso | null;
}

export type DecisaoDePacing =
  | { liberado: true }
  | { liberado: false; motivo: "espacamento" | "teto_diario"; liberaEm: Date };

export interface PacingDoAviso {
  decide(orgId: string, channelSessionId: string, nowLocal: Date): Promise<DecisaoDePacing>;
  registraEnvio(orgId: string, channelSessionId: string, when: Date): Promise<void>;
}

export interface AvisoDeps {
  db: AvisoDb;
  transporte: TransporteDoAviso;
  pacing: PacingDoAviso;
  clock: () => Date;

  urlPublica: string;
  origemDoDreno: () => "worker" | "request";

  audita: (inputLocal4: {
    action: "ai.case_alert_sent" | "ai.case_alert_failed";
    organizationId: string;
    caseId: string;
    metadata: Record<string, unknown>;
  }) => void;
}

export interface DesfechoDoAviso {

  status: "ok" | "skipped" | "retry";
  detail: string;
  retry_at?: string;
}

function skipped(detail: string): DesfechoDoAviso {
  return { status: "skipped", detail };
}
function retry(whenLocal: Date, detail: string): DesfechoDoAviso {
  return { status: "retry", detail, retry_at: whenLocal.toISOString() };
}
function textOrNullValue(v: unknown): string | null {
  return typeof v === "string" && v.trim().length > 0 ? v : null;
}


async function destinationOfSend(
  deps: AvisoDeps,
  orgId: string,
  cfg: ConfigDoAviso,
  conversationId: string | null,
  contactId: string | null,
): Promise<DestinoDoAviso> {
  return resolveDestinoDoEnvio({
    config: { destino_modo: cfg.destino_modo, telefone_destino: cfg.telefone_destino },
    organizationId: orgId,
    conversationId,
    contactId,
    carregaMundo: deps.db.carregaMundoDoAviso,
    aviso: "caso",
  });
}


function passedOfCap(row: EventRow, nowLocal2: Date): boolean {
  if (!row.created_at) return false;
  const emitted = Date.parse(row.created_at);
  if (Number.isNaN(emitted)) return false;
  return nowLocal2.getTime() - emitted > IDADE_MAXIMA_DO_EVENTO_MS;
}


function phraseOfError(codeLocal: ErroDaEntregaDeAviso): string {
  return FRASE_DO_ERRO_DO_AVISO[codeLocal];
}


export async function aplicaAvisoDeCaso(
  deps: AvisoDeps,
  row: EventRow,
): Promise<DesfechoDoAviso> {
  const nowLocal3 = deps.clock();
  const orgId = row.organization_id;
  const caseId = textOrNullValue(row.payload.case_id);


  if (row.event_type === EVENTO_CASO_FECHADO) {
    if (!caseId) return skipped("payload_incompleto");
    const canceled = await deps.db.cancelaPendentesDoCaso(orgId, caseId);
    return canceled > 0
      ? { status: "ok", detail: `cancelado=${canceled}` }
      : skipped("nada_pendente");
  }
  const updateLocal = row.event_type === EVENTO_CASO_ATUALIZADO;
  if (row.event_type !== EVENTO_CASO_ABERTO && !updateLocal) return skipped("evento_ignorado");
  const caseEventId = updateLocal ? textOrNullValue(row.payload.case_event_id) : null;
  const configRevision = updateLocal ? textOrNullValue(row.payload.config_revision) : null;
  if (updateLocal && (!caseEventId || !configRevision)) return skipped("atualizacao_sem_vinculo");



  if (deps.origemDoDreno() === "request") {
    return retry(
      new Date(nowLocal3.getTime() + ADIAMENTO_DO_DRENO_EM_REQUEST_MS),
      "adiado: dreno dentro do webhook",
    );
  }


  if (!caseId) return skipped("payload_incompleto");


  const cfg = await deps.db.carregaConfig(orgId);
  if (!cfg || !cfg.ligado || !cfg.channel_session_id) {
    if (updateLocal) await deps.db.cancelaAtualizacao?.(orgId, caseId, caseEventId!);
    return skipped("sem_configuracao");
  }
  const channelSessionId = cfg.channel_session_id;


  if (passedOfCap(row, nowLocal3)) {
    if (updateLocal) await deps.db.cancelaAtualizacao?.(orgId, caseId, caseEventId!, "expirou");
    return skipped("evento_velho");
  }


  const caseValue = await deps.db.carregaCaso(orgId, caseId);
  if (!caseValue) return skipped("caso_inexistente");
  if (!ORIGINS_ACCEPTED.has(caseValue.source ?? "")) return skipped(`origem_nao_aceita:${caseValue.source}`);
  if (!STATUS_OPEN.has(caseValue.status)) return skipped(`caso_fechado:${caseValue.status}`);

  const fact = updateLocal && caseEventId && configRevision
    ? await deps.db.carregaAtualizacao?.(orgId, caseId, caseEventId, configRevision)
    : null;
  if (updateLocal && (!fact || fact.conversationId !== caseValue.conversation_id ||
      fact.conversationId !== row.payload.conversation_id || fact.contactId !== row.payload.contact_id)) {
    await deps.db.cancelaAtualizacao?.(orgId, caseId, caseEventId!);
    return skipped("atualizacao_superada");
  }



  const contactId = textOrNullValue(row.payload.contact_id);
  const destination: DestinoDoAviso = await destinationOfSend(deps, orgId, cfg, caseValue.conversation_id, contactId);


  if (!destination.telefone) {
    if (updateLocal) await deps.db.cancelaAtualizacao?.(orgId, caseId, caseEventId!);
    return skipped("sem_destino");
  }
  const numberOfNotice = destination.telefone;


  const { criada: created, reivindicada: claimed, entrega: delivery } = await deps.db.reivindicaEntrega({
    organizationId: orgId,
    caseId,
    destino: numberOfNotice,
    channelSessionId,
    ...(caseEventId ? { caseEventId } : {}),
  });
  if (!delivery) return skipped("reivindicacao_sem_linha");

  if (!created) {

    if (delivery.status !== "pendente") return skipped(`ja_resolvido:${delivery.status}`);
    if (delivery.tentativas >= TETO_ABSOLUTO_DE_TENTATIVAS) {
      return await condena(deps, orgId, caseValue, delivery, "indeterminado", null, nowLocal3);
    }
    const sinceOTouch = nowLocal3.getTime() - Date.parse(delivery.updated_at);
    if (!claimed && sinceOTouch >= 0 && sinceOTouch < JANELA_DE_REIVINDICACAO_MS) {
      return retry(
        new Date(nowLocal3.getTime() + JANELA_DE_REIVINDICACAO_MS),
        "another round is sending this notification",
      );
    }
  }


  const ageFromDelivery = nowLocal3.getTime() - Date.parse(delivery.created_at);
  if (Number.isFinite(ageFromDelivery) && ageFromDelivery > VALIDADE_DA_ENTREGA_MS) {
    return await condena(deps, orgId, caseValue, delivery, "expirou", null, nowLocal3, "cancelado");
  }



  if (contactId && (await deps.db.contatoAnonimizado(orgId, contactId))) {
    await deps.db.atualizaEntrega(orgId, delivery.id, {
      status: "cancelado",
      erro_codigo: "titular_anonimizado",
    });
    return skipped("titular_anonimizado");
  }

  const attempts = delivery.tentativas + 1;


  const channelLocal3 = await deps.db.carregaCanal(orgId, channelSessionId);
  if (!channelLocal3 || channelLocal3.archived_at) {
    return await condena(deps, orgId, caseValue, delivery, "canal_arquivado", null, nowLocal3);
  }

  if (channelLocal3.desativado) {
    return await condena(deps, orgId, caseValue, delivery, "canal_desativado", null, nowLocal3);
  }


  let model: ModeloDoAviso | null = null;
  if (!channelLocal3.aceitaMensagemLivre) {
    if (cfg.modelo_id && deps.db.carregaModeloDoAviso) {
      const evaluation = await deps.db.carregaModeloDoAviso(orgId, channelSessionId, cfg.modelo_id);


      if (!evaluation.ok && evaluation.motivo === "indeterminado") {
        if (attempts >= TETO_DE_TENTATIVAS_DE_ENVIO) {
          return await condena(deps, orgId, caseValue, delivery, "indeterminado", null, nowLocal3);
        }
        await deps.db.atualizaEntrega(orgId, delivery.id, { tentativas: attempts, erro_codigo: "indeterminado" });
        return retry(new Date(nowLocal3.getTime() + ADIAMENTO_DO_CANAL_MS), "notification template not checked");
      }
      model = evaluation.ok ? evaluation.modelo : null;
    }
    if (!model) {
      return await condena(deps, orgId, caseValue, delivery, "canal_nao_aceita_aviso_livre", null, nowLocal3);
    }
  }
  if (channelLocal3.status !== "WORKING") {
    if (attempts >= TETO_DE_TENTATIVAS_DO_CANAL) {
      return await condena(deps, orgId, caseValue, delivery, "canal_desconectado", channelLocal3.status, nowLocal3);
    }
    await deps.db.atualizaEntrega(orgId, delivery.id, { tentativas: attempts, erro_codigo: "canal_desconectado" });
    return retry(new Date(nowLocal3.getTime() + ADIAMENTO_DO_CANAL_MS), `canal ${channelLocal3.status}`);
  }


  if (!urlPublicaUsavel(deps.urlPublica)) {
    return await condena(deps, orgId, caseValue, delivery, "sem_endereco_publico", null, nowLocal3);
  }


  if (!(await deps.transporte.configurado(orgId, channelLocal3))) {
    if (attempts >= TETO_DE_TENTATIVAS_DE_ENVIO) {
      return await condena(deps, orgId, caseValue, delivery, "transporte_ausente", null, nowLocal3);
    }
    await deps.db.atualizaEntrega(orgId, delivery.id, { tentativas: attempts, erro_codigo: "transporte_ausente" });
    return retry(new Date(nowLocal3.getTime() + ADIAMENTO_DO_CANAL_MS), "transport down");
  }


  const pacing = await deps.pacing.decide(orgId, channelSessionId, nowLocal3);
  if (!pacing.liberado) {


    await deps.db.atualizaEntrega(orgId, delivery.id, {
      erro_codigo: pacing.motivo === "teto_diario" ? "teto_diario_do_numero" : null,
    });
    return retry(pacing.liberaEm, `pacing:${pacing.motivo}`);
  }



  if (await deps.db.destinoEhDaPropriaOrganizacao(orgId, numberOfNotice)) {
    return await condena(
      deps,
      orgId,
      caseValue,
      delivery,
      "destino_da_propria_organizacao",
      null,
      nowLocal3,
    );
  }

  // ── 12. O destino ────────────────────────────────────────────────────────
  const to = await deps.transporte.resolveDestino(orgId, channelLocal3, numberOfNotice);
  if (!to) {
    return await condena(deps, orgId, caseValue, delivery, "destino_invalido", null, nowLocal3);
  }


  const mark = await deps.db.marcaDaOrganizacao(orgId);
  const name = contactId ? await deps.db.nomeDoContato(orgId, contactId) : null;
  const body = montarAvisoDeCaso({
    marca: mark.nome,
    idioma: mark.idioma,
    kind: caseValue.kind,
    source: caseValue.source,
    title: caseValue.title,
    summary: caseValue.summary,
    blocker: caseValue.blocker,
    caseId: caseValue.id,
    nomeDoCliente: name,
    link: linkDoCaso(deps.urlPublica, caseValue.id),


    respostaWhatsappHabilitada: cfg.resposta_whatsapp_habilitada && destination.origem === "numero_da_empresa",
    ...(fact && caseEventId ? { atualizacao: { ...fact, eventId: caseEventId } } : {}),
  });


  const cfgNow = await deps.db.carregaConfig(orgId);
  const caseNow = await deps.db.carregaCaso(orgId, caseId);
  const destinationNow = cfgNow
    ? await destinationOfSend(deps, orgId, cfgNow, caseValue.conversation_id, contactId)
    : null;
  if (!cfgNow?.ligado || cfgNow.channel_session_id !== channelSessionId ||
      destinationNow?.telefone !== numberOfNotice || destinationNow.origem !== destination.origem ||
      cfgNow.resposta_whatsapp_habilitada !== cfg.resposta_whatsapp_habilitada ||
      !caseNow || !STATUS_OPEN.has(caseNow.status) ||
      (updateLocal && !(await deps.db.carregaAtualizacao?.(orgId, caseId, caseEventId!, configRevision!)))) {
    await deps.db.atualizaEntrega(orgId, delivery.id, { status: "cancelado", erro_codigo: null });
    return skipped("envio_superado");
  }


  let externalId: string | null = null;
  try {
    const reply = model
      ? await deps.transporte.envia(orgId, channelLocal3, to, body, { modelo: model })
      : await deps.transporte.envia(orgId, channelLocal3, to, body);
    externalId = reply.externalId;
  } catch (err) {
    const cause = err instanceof Error ? err.message : String(err);
    if (attempts >= TETO_DE_TENTATIVAS_DE_ENVIO) {
      return await condena(deps, orgId, caseValue, delivery, "falha_no_envio", cause, nowLocal3);
    }
    await deps.db.atualizaEntrega(orgId, delivery.id, {
      tentativas: attempts,
      erro_codigo: "falha_no_envio",
      erro_detalhe: cause.slice(0, 300),
    });
    return retry(new Date(nowLocal3.getTime() + ADIAMENTO_DO_CANAL_MS), "sending refused");
  }



  await deps.db.atualizaEntrega(orgId, delivery.id, {
    status: "enviado",
    tentativas: attempts,
    erro_codigo: null,
    erro_detalhe: null,
    external_id: externalId,

    corpo_hash: createHash("sha256").update(body).digest("hex"),
    enviado_em: nowLocal3.toISOString(),
  });

  await afterOfSend(deps, orgId, channelSessionId, caseValue, delivery, to, nowLocal3, {

    registraJid: destination.origem === "numero_da_empresa",
  });

  deps.audita({
    action: "ai.case_alert_sent",
    organizationId: orgId,
    caseId: caseValue.id,
    metadata: { entrega_id: delivery.id, canal: channelSessionId, tentativas: attempts },
  });

  return { status: "ok", detail: `sent channel=${channelSessionId} attempts=${attempts}` };
}


async function afterOfSend(
  deps: AvisoDeps,
  orgId: string,
  channelSessionId: string,
  caseValueLocal: CasoDoAviso,
  deliveryLocal: EntregaDoAviso,
  to: string,
  nowLocal4: Date,
  optionsLocal: { registraJid: boolean },
): Promise<void> {
  try {
    await deps.pacing.registraEnvio(orgId, channelSessionId, nowLocal4);
  } catch (err) {
    logger.warn("[aviso-de-caso] envio não contabilizado no pacing", {
      organizationId: orgId,
      channelSessionId,
      causa: err instanceof Error ? err.message : String(err),
    });
  }
  if (optionsLocal.registraJid) {
    try {
      await deps.db.registraJidDoAviso(orgId, to);
    } catch (err) {
      logger.warn("[aviso-de-caso] JID do destino não registrado", {
        organizationId: orgId,
        causa: err instanceof Error ? err.message : String(err),
      });
    }
  }
  try {
    await deps.db.registraEventoDoCaso({
      organizationId: orgId,
      caseId: caseValueLocal.id,
      kind: "alert_sent",
      actorKind: "system",


      metadata: { entrega_id: deliveryLocal.id, destino_mascarado: mascara(deliveryLocal.destino) },
    });
  } catch (err) {
    logger.warn("[aviso-de-caso] linha do tempo do caso não registrou o aviso", {
      organizationId: orgId,
      causa: err instanceof Error ? err.message : String(err),
    });
  }
}


export function mascara(phoneLocal2: string): string {
  const d = phoneLocal2.replace(/\D/g, "");
  return d.length <= 4 ? "••••" : `••••${d.slice(-4)}`;
}


async function condena(
  deps: AvisoDeps,
  orgId: string,
  caseValueLocal2: CasoDoAviso,
  deliveryLocal2: EntregaDoAviso,
  codeLocal2: ErroDaEntregaDeAviso,
  detailLocal: string | null,
  nowLocal5: Date,
  status: "falhou" | "cancelado" = "falhou",
): Promise<DesfechoDoAviso> {
  await deps.db.atualizaEntrega(orgId, deliveryLocal2.id, {
    status,
    tentativas: deliveryLocal2.tentativas + 1,
    erro_codigo: codeLocal2,
    erro_detalhe: detailLocal ? detailLocal.slice(0, 300) : null,
  });

  try {
    await deps.db.avisaNaCentral({
      organizationId: orgId,
      caseId: caseValueLocal2.id,
      titulo: "A conversation alert didn't reach the team's WhatsApp",


      corpo: `${phraseOfError(codeLocal2)} The conversation is still waiting in the queue.`,
    });
  } catch (err) {
    logger.warn("[aviso-de-caso] item da Central não foi aberto", {
      organizationId: orgId,
      causa: err instanceof Error ? err.message : String(err),
    });
  }

  deps.audita({
    action: "ai.case_alert_failed",
    organizationId: orgId,
    caseId: caseValueLocal2.id,


    metadata: {
      entrega_id: deliveryLocal2.id,
      erro_codigo: codeLocal2,
      destino_mascarado: mascara(deliveryLocal2.destino),
      quando: nowLocal5.toISOString(),
    },
  });

  return skipped(`${status}:${codeLocal2}`);
}

// Adapter de produção — `AvisoDb` sobre o client de service role.

/**
 * ⚠️ TODA consulta filtra `organization_id` À MÃO. O client é o de service
 * role, que BYPASSA a RLS:
 */
export function createSupabaseAvisoDb(admin: SupabaseClient): AvisoDb {
  return {
    async carregaConfig(orgId) {
      const { data, error } = await admin
        .from("config_aviso_de_caso")
        .select(
          "organization_id, channel_session_id, telefone_destino, destino_jid, ligado, resposta_whatsapp_habilitada, destino_modo, modelo_id",
        )
        .eq("organization_id", orgId)
        .maybeSingle();
      if (error) throw new Error(error.message);
      return (data as ConfigDoAviso | null) ?? null;
    },


    async carregaMundoDoAviso({ organizationId, conversationId, contactId }) {
      const { carregaMundoDoAviso: loadsWorldOfNotice } = await import("@/lib/escalacao/membros-do-aviso");
      return loadsWorldOfNotice(admin, { organizationId, conversationId, contactId });
    },

    async carregaCaso(orgId, caseId) {
      const { data, error } = await admin
        .from("agent_cases")
        .select("id, organization_id, conversation_id, kind, source, status, title, summary, blocker")
        .eq("organization_id", orgId)
        .eq("id", caseId)
        .maybeSingle();
      if (error) throw new Error(error.message);
      return (data as CasoDoAviso | null) ?? null;
    },

    async contatoAnonimizado(orgId, contactId) {
      const { data, error } = await admin
        .from("contacts")
        .select("is_anonymized")
        .eq("organization_id", orgId)
        .eq("id", contactId)
        .maybeSingle();
      // Falha ABERTA na informação: não saber se o contato foi anonimizado não
      // pode virar "foi".
      if (error) throw new Error(error.message);
      return Boolean((data as { is_anonymized?: boolean } | null)?.is_anonymized);
    },

    async cancelaAtualizacao(orgId, caseId, eventId, errorLocal2) {
      const pending = (patch: PatchDaEntrega) => admin.from("entregas_de_aviso_de_caso")
        .update(patch)
        .eq("organization_id", orgId).eq("case_id", caseId)
        .eq("update_event_id", eventId).eq("status", "pendente");


      if (errorLocal2) {
        const { error } = await pending({ status: "cancelado", erro_codigo: errorLocal2 }).is("erro_codigo", null);
        if (error) throw new Error(error.message);
      }
      const { error } = await pending({ status: "cancelado" });
      if (error) throw new Error(error.message);
    },

    async carregaAtualizacao(orgId, caseId, eventId, configRevision) {
      const { data, error } = await admin.rpc("fn_ler_retorno_de_caso", {
        p_org: orgId, p_case: caseId, p_event: eventId, p_config_revision: configRevision,
      });
      if (error) throw new Error(error.message);
      return data as { info: string; ask: string; contactId: string; conversationId: string } | null;
    },

    async reivindicaEntrega({ organizationId, caseId, destino: destinationLocal, channelSessionId, caseEventId }) {
      const { data, error } = await admin
        .from("entregas_de_aviso_de_caso")
        .insert({
          organization_id: organizationId,
          case_id: caseId,
          destino: destinationLocal,
          channel_session_id: channelSessionId,
          status: "pendente",
          update_event_id: caseEventId ?? null,
        })
        .select("id, organization_id, case_id, destino, status, tentativas, created_at, updated_at")
        .maybeSingle();

      if (!error) return { criada: true, entrega: (data as EntregaDoAviso | null) ?? null };


      if (error.code !== "23505") throw new Error(error.message);

      const query = admin
        .from("entregas_de_aviso_de_caso")
        .select("id, organization_id, case_id, destino, status, tentativas, created_at, updated_at")
        .eq("organization_id", organizationId)
        .eq("case_id", caseId)
        .eq("destino", destinationLocal);
      const reread = await (caseEventId ? query.eq("update_event_id", caseEventId) : query.is("update_event_id", null)).maybeSingle();
      if (reread.error) throw new Error(reread.error.message);
      const previous = (reread.data as EntregaDoAviso | null) ?? null;

      if (previous?.status === "pendente" && Date.now() - Date.parse(previous.updated_at) >= JANELA_DE_REIVINDICACAO_MS) {
        const resumption = await admin.from("entregas_de_aviso_de_caso")
          .update({ updated_at: new Date().toISOString() })
          .eq("organization_id", organizationId).eq("id", previous.id)
          .eq("status", "pendente").eq("updated_at", previous.updated_at)
          .select("id, organization_id, case_id, destino, status, tentativas, created_at, updated_at").maybeSingle();
        if (resumption.error) throw new Error(resumption.error.message);
        if (resumption.data) return { criada: false, reivindicada: true, entrega: resumption.data as EntregaDoAviso };
        return { criada: false, entrega: { ...previous, updated_at: new Date().toISOString() } };
      }
      return { criada: false, entrega: previous };
    },

    async atualizaEntrega(orgId, deliveryIdLocal, patch) {
      const { error } = await admin
        .from("entregas_de_aviso_de_caso")
        .update(patch)
        .eq("organization_id", orgId)
        .eq("id", deliveryIdLocal);
      if (error) throw new Error(error.message);
    },

    async cancelaPendentesDoCaso(orgId, caseId) {
      const { data, error } = await admin
        .from("entregas_de_aviso_de_caso")
        .update({ status: "cancelado", erro_codigo: null })
        .eq("organization_id", orgId)
        .eq("case_id", caseId)
        .eq("status", "pendente")
        .select("id");
      if (error) throw new Error(error.message);
      return (data ?? []).length;
    },

    async carregaCanal(orgId, channelSessionId) {
      const { data, error } = await admin
        .from("channel_sessions")
        .select("id, status, archived_at, provider, metadata")
        .eq("organization_id", orgId)
        .eq("id", channelSessionId)
        .maybeSingle();
      if (error) throw new Error(error.message);
      if (!data) return null;
      const rowLocal = data as {
        id: string;
        status: string;
        archived_at: string | null;
        provider: string | null;
        metadata: unknown;
      };


      const { capabilitiesOf, transportaMensagem: transportsMessage } = await import("@/lib/channels/capabilities");
      let accepted = false;
      if (transportsMessage(rowLocal.provider)) {
        try {
          accepted = capabilitiesOf(rowLocal.provider as never).freeformOutsideWindow;
        } catch {
          accepted = false;
        }
      }
      return {
        id: rowLocal.id,
        status: rowLocal.status,
        archived_at: rowLocal.archived_at,
        aceitaMensagemLivre: accepted,
        desativado: canalDesativado(rowLocal.metadata),
      };
    },


    async carregaModeloDoAviso(orgId, channelSessionId, modelIdLocal) {
      const { carregarModeloDoAviso: loadModelOfNotice } = await import("./modelo-do-aviso");
      return loadModelOfNotice(admin, { organizationId: orgId, channelSessionId, modeloId: modelIdLocal });
    },


    async destinoEhDaPropriaOrganizacao(orgId, phoneLocal3) {
      const variants = phoneLookupVariants(phoneLocal3).map((v) => v.replace(/\D/g, ""));
      if (variants.length === 0) return false;
      // ⚠️ `organization_id` filtrado À MÃO: o client é o de service role, que
      // BYPASSA a RLS. A organização vem da linha do `event_log`.
      const { data, error } = await admin
        .from("channel_sessions")
        .select("id, phone_number")
        .eq("organization_id", orgId)
        .is("archived_at", null)
        .not("phone_number", "is", null);
      if (error) throw new Error(error.message);
      return ((data ?? []) as Array<{ phone_number: string | null }>).some(
        (rowLocal2) =>
          rowLocal2.phone_number !== null &&

          variants.includes(rowLocal2.phone_number.replace(/\D/g, "")),
      );
    },

    async avisaNaCentral({ organizationId, caseId, titulo: titleLocal, corpo: bodyLocal }) {


      const { data: alreadyHas } = await admin
        .from("agent_inbox_items")
        .select("id")
        .eq("organization_id", organizationId)
        .eq("kind", "aviso_de_caso_nao_entregue")
        .eq("ref_id", caseId)
        .eq("status", "open")
        .maybeSingle();
      if (alreadyHas) return;

      const { error } = await admin.from("agent_inbox_items").insert({
        organization_id: organizationId,
        kind: "aviso_de_caso_nao_entregue",


        severity: "warn",
        title: titleLocal,
        body: bodyLocal,
        ref_kind: "agent_case",
        ref_id: caseId,
        status: "open",
      });
      if (error) throw new Error(error.message);
    },

    async registraEventoDoCaso({ organizationId, caseId, kind, actorKind, metadata }) {
      const { error } = await admin.from("agent_case_events").insert({
        organization_id: organizationId,
        case_id: caseId,
        kind,
        actor_kind: actorKind,
        metadata,
      });
      if (error) throw new Error(error.message);
    },

    async registraJidDoAviso(orgId, jid) {
      const { error } = await admin.rpc("fn_registrar_jid_do_aviso" as never, {
        p_org: orgId,
        p_jid: jid,
      } as never);
      if (error) throw new Error(error.message);
    },

    async nomeDoContato(orgId, contactId) {
      const { data, error } = await admin
        .from("contacts")
        .select("name, display_name")
        .eq("organization_id", orgId)
        .eq("id", contactId)
        .maybeSingle();
      if (error) throw new Error(error.message);
      if (!data) return null;
      const { nomeDoContato: nameOfContact } = await import("@/lib/contacts/rotulo-do-contato");
      return nameOfContact(data as never);
    },

    async marcaDaOrganizacao(orgId) {
      const [{ marcaDaSaida: markFromOutput }, { normalizarIdioma: normalizeLanguage }] = await Promise.all([
        import("@/lib/branding/saida"),
        import("@/lib/i18n/idiomas"),
      ]);
      const markLocal = await markFromOutput(orgId, { semMemo: true });
      const { data } = await admin
        .from("organizations")
        .select("locale")
        .eq("id", orgId)
        .maybeSingle();
      return {
        nome: markLocal.nome,
        idioma: normalizeLanguage((data as { locale?: string | null } | null)?.locale ?? null),
      };
    },
  };
}
