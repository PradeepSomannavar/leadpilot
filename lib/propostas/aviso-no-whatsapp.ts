// lib/propostas/aviso-no-whatsapp.ts

import type { EventRow } from "@/lib/event-log/dispatcher";
import {
  CHANNEL_DEFERRAL_MS,
  REQUEST_DRAIN_DEFERRAL_MS,
  MAX_EVENT_AGE_MS,
  SEND_ATTEMPT_CAP,
  CHANNEL_ATTEMPT_CAP,
  mask,
  type NoticeChannel,
  type NoticeConfig,
  type NoticePacing,
  type NoticeTransport,
} from "@/lib/escalacao/aviso-ao-suporte";
import { resolveSendDestination, type NoticeContextData } from "@/lib/escalacao/membros-do-aviso";
import { firstName } from "@/lib/escalacao/texto-do-aviso";
import { usablePublicUrl } from "@/lib/escalacao/url-publica";
import { translate } from "@/lib/i18n/dicionario";
import type { Idioma } from "@/lib/i18n/idiomas";

export const EVENTO_PROPOSTA_PRONTA = "proposal.ready_for_review";

export interface AvisoDePropostaDb {
  preferencia(orgId: string): Promise<boolean>;
  carregaConfig(orgId: string): Promise<NoticeConfig | null>;
  carregaProposta(orgId: string, proposalId: string): Promise<{
    titulo: string | null;
    status: string;
    contact_id: string | null;

    conversation_id?: string | null;
  } | null>;

  carregaMundoDoAviso?(entry: {
    organizationId: string;
    conversationId: string | null;
    contactId: string | null;
  }): Promise<NoticeContextData>;
  avisoAberto(orgId: string, proposalId: string): Promise<boolean>;
  nomeDoContato(orgId: string, contactId: string): Promise<string | null>;
  carregaCanal(orgId: string, channelSessionId: string): Promise<NoticeChannel | null>;
  /** A mesma pergunta do aviso de caso: o destino é uma conexão ATIVA desta organização? */
  destinoEhDaPropriaOrganizacao(orgId: string, phone: string): Promise<boolean>;
  registraJidDoAviso(orgId: string, jid: string): Promise<void>;
  marcaDaOrganizacao(orgId: string): Promise<{ nome: string; idioma: Idioma }>;
}

export interface AvisoDePropostaDeps {
  db: AvisoDePropostaDb;
  transporte: NoticeTransport;
  pacing: NoticePacing;
  clock: () => Date;
  urlPublica: string;
  origemDoDreno: () => "worker" | "request";
  audita: (entry: {
    action: "proposal.aviso_whatsapp_enviado" | "proposal.aviso_whatsapp_falhou";
    organizationId: string;
    propostaId: string;
    metadata: Record<string, unknown>;
  }) => void;
}

export interface DesfechoDoAvisoDeProposta {
  status: "ok" | "skipped" | "retry";
  detail: string;
  retry_at?: string;
}

const skipped = (detail: string): DesfechoDoAvisoDeProposta => ({ status: "skipped", detail });
const retry = (when: Date, detail: string): DesfechoDoAvisoDeProposta => ({ status: "retry", detail, retry_at: when.toISOString() });

export function linkDaProposta(base: string, proposalId: string): string {
  return `${base.replace(/\/+$/, "")}/app/proposals/${proposalId}`;
}

export function montarAvisoDeProposta(e: { marca: string; idioma: Idioma; titulo: string | null; cliente: string | null; link: string }): string {
  const t = (text: string): string => translate(text, e.idioma);
  const rows = [`📄 ${e.marca}: ${t("the AI drafted a proposal")}`, ""];
  const title = (e.titulo ?? "").trim().slice(0, 80);
  if (title) rows.push(`${t("Proposal")}: ${title}`);
  const customer = firstName(e.cliente);
  if (customer) rows.push(`${t("Client")}: ${customer}`);
  rows.push("", `${t("Review and send")}: ${e.link}`, "");
  rows.push(t("Replying here doesn't reach the client — open the link to review."));
  return rows.join("\n");
}

function exceededLimit(row: EventRow, now: Date): boolean {
  if (!row.created_at) return false;
  const issued = Date.parse(row.created_at);
  return !Number.isNaN(issued) && now.getTime() - issued > MAX_EVENT_AGE_MS;
}

export async function aplicaAvisoDeProposta(deps: AvisoDePropostaDeps, row: EventRow): Promise<DesfechoDoAvisoDeProposta> {
  if (row.event_type !== EVENTO_PROPOSTA_PRONTA) return skipped("evento_ignorado");
  const now = deps.clock();
  const orgId = row.organization_id;

  if (deps.origemDoDreno() === "request") {
    return retry(new Date(now.getTime() + REQUEST_DRAIN_DEFERRAL_MS), "adiado: dreno dentro da requisição");
  }

  const proposalId =
    (typeof row.payload.proposal_id === "string" ? row.payload.proposal_id : null) ??
    (typeof row.entity_id === "string" ? row.entity_id : null);
  if (!proposalId) return skipped("payload_incompleto");

  if (!(await deps.db.preferencia(orgId))) return skipped("desligado_em_propostas");

  const cfg = await deps.db.carregaConfig(orgId);
  if (!cfg || !cfg.ligado || !cfg.channel_session_id) return skipped("sem_configuracao");
  const channelId = cfg.channel_session_id;

  if (exceededLimit(row, now)) return skipped("evento_velho");

  const proposal = await deps.db.carregaProposta(orgId, proposalId);
  if (!proposal || proposal.status !== "rascunho") return skipped("proposta_fora_de_rascunho");
  if (!(await deps.db.avisoAberto(orgId, proposalId))) return skipped("aviso_ja_resolvido");

  const attempt = row.attempts + 1;
  const failure = (code: string): DesfechoDoAvisoDeProposta => {
    deps.audita({
      action: "proposal.aviso_whatsapp_falhou",
      organizationId: orgId,
      propostaId: proposalId,
      metadata: { codigo: code, canal: channelId, tentativas: attempt },
    });
    return skipped(code);
  };

  const channel = await deps.db.carregaCanal(orgId, channelId);
  if (!channel || channel.archived_at) return failure("canal_arquivado");
  if (channel.desativado) return failure("canal_desativado");
  if (!channel.aceitaMensagemLivre) return failure("canal_nao_aceita_aviso_livre");
  if (channel.status !== "WORKING") {
    if (attempt >= CHANNEL_ATTEMPT_CAP) return failure("canal_desconectado");
    return retry(new Date(now.getTime() + CHANNEL_DEFERRAL_MS), `canal ${channel.status}`);
  }

  if (!usablePublicUrl(deps.urlPublica)) return failure("sem_endereco_publico");

  if (!(await deps.transporte.configurado(orgId, channel))) {
    if (attempt >= SEND_ATTEMPT_CAP) return failure("transporte_ausente");
    return retry(new Date(now.getTime() + CHANNEL_DEFERRAL_MS), "transport down");
  }

  const pacing = await deps.pacing.decide(orgId, channelId, now);
  if (!pacing.liberado) return retry(pacing.liberaEm, `pacing:${pacing.motivo}`);



  const destination = await resolveSendDestination({
    config: { destino_modo: cfg.destino_modo, telefone_destino: cfg.telefone_destino },
    organizationId: orgId,
    conversationId: proposal.conversation_id ?? null,
    contactId: proposal.contact_id,
    carregaMundo: deps.db.carregaMundoDoAviso,
    aviso: "proposta",
  });
  if (!destination.telefone) return failure("sem_destino");


  if (await deps.db.destinoEhDaPropriaOrganizacao(orgId, destination.telefone)) {
    return failure("destino_da_propria_organizacao");
  }

  const to = await deps.transporte.resolveDestino(orgId, channel, destination.telefone);
  if (!to) return failure("destino_invalido");

  const brand = await deps.db.marcaDaOrganizacao(orgId);
  const customer = proposal.contact_id ? await deps.db.nomeDoContato(orgId, proposal.contact_id) : null;
  const body = montarAvisoDeProposta({
    marca: brand.nome,
    idioma: brand.idioma,
    titulo: proposal.titulo,
    cliente: customer,
    link: linkDaProposta(deps.urlPublica, proposalId),
  });

  try {
    await deps.transporte.envia(orgId, channel, to, body);
  } catch {
    if (attempt >= SEND_ATTEMPT_CAP) return failure("falha_no_envio");
    return retry(new Date(now.getTime() + CHANNEL_DEFERRAL_MS), "sending refused");
  }



  try {
    await deps.pacing.registraEnvio(orgId, channelId, now);
  } catch {
    /* o ledger é best-effort depois do envio — ver comentário acima */
  }


  if (destination.origem === "numero_da_empresa") {
    try {
      await deps.db.registraJidDoAviso(orgId, to);
    } catch {
      /* idem */
    }
  }
  deps.audita({
    action: "proposal.aviso_whatsapp_enviado",
    organizationId: orgId,
    propostaId: proposalId,
    metadata: {
      canal: channelId,
      tentativas: attempt,
      destino_mascarado: mask(destination.telefone),


      destino: destination.origem,
    },
  });
  return { status: "ok", detail: `sent channel=${channelId}` };
}
