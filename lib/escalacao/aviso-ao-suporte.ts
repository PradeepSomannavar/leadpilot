/** O WHATSAPP DA EQUIPE É AVISADO QUANDO A IA ABRE UM CASO. */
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

/** Os dois eventos deste consumidor — os MESMOS literais de `gatilho-caso.ts`. */
export const EVENTO_CASO_ABERTO = "ai.case_opened";
export const EVENTO_CASO_FECHADO = "ai.case_closed";
export const EVENTO_CASO_ATUALIZADO = "ai.case_updated";

/** Teto de idade do EVENTO: 30 minutos. */
export const IDADE_MAXIMA_DO_EVENTO_MS = 30 * 60 * 1000;

/** Validade da ENTREGA: 24 horas. */
export const VALIDADE_DA_ENTREGA_MS = 24 * 60 * 60 * 1000;

/**
 * Janela em que uma reivindicação recente é lida como "outro processo está
 * enviando agora".
 */
export const JANELA_DE_REIVINDICACAO_MS = 2 * 60 * 1000;

/** Tentativas de canal fora do ar antes de desistir. ~30 min de indisponibilidade. */
export const TETO_DE_TENTATIVAS_DO_CANAL = 6;
/** Tentativas com o transporte recusando o envio antes de desistir. */
export const TETO_DE_TENTATIVAS_DE_ENVIO = 3;
/** Teto ABSOLUTO — a rede embaixo de todas as outras. */
export const TETO_ABSOLUTO_DE_TENTATIVAS = 10;

/** Adiamento quando o dreno está rodando DENTRO de uma requisição HTTP. */
export const ADIAMENTO_DO_DRENO_EM_REQUEST_MS = 15 * 1000;
/** Adiamento enquanto o canal não volta. */
export const ADIAMENTO_DO_CANAL_MS = 5 * 60 * 1000;

/** As duas origens de caso que merecem aviso. */
const ORIGENS_ACEITAS = new Set(["agent", "guardrail_autofallback"]);
/** Os dois estados em que o caso ainda espera alguém. */
const STATUS_ABERTOS = new Set(["awaiting_human", "awaiting_lead"]);

export interface ConfigDoAviso {
  organization_id: string;
  channel_session_id: string | null;
  telefone_destino: string;
  destino_jid: string | null;
  ligado: boolean;
  resposta_whatsapp_habilitada: boolean;
  /**
   * `fixo` (o `default` da coluna, e o valor de toda linha gravada antes do
   * #3803) ou `responsavel`.
   */
  destino_modo?: string | null;
  /**
   * O modelo aprovado que leva o aviso quando a conexão só manda modelo
   * (migration 9094). Ausente/`null` = texto livre, e a conexão precisa aceitar.
   */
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
  /** CAPACIDADE, nunca o nome do provedor — quem resolve é `lib/channels/`. */
  aceitaMensagemLivre: boolean;
  /** Pausado pelo operador (`metadata.disabled`). Ausente = ligado, a leitura estrita de `canalDesativado`. */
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
  cancelaAtualizacao?(orgId: string, caseId: string, eventId: string, erro?: ErroDaEntregaDeAviso): Promise<void>;
  /** Relê o fato/ciclo/configuração/fronteira canônicos; nunca usa texto do payload. */
  carregaAtualizacao?(orgId: string, caseId: string, eventId: string, configRevision: string): Promise<{ info: string; ask: string; contactId: string; conversationId: string } | null>;
  carregaCaso(orgId: string, caseId: string): Promise<CasoDoAviso | null>;
  contatoAnonimizado(orgId: string, contactId: string): Promise<boolean>;
  /** INSERT com a `unique`; `criada:false` = outro processo chegou primeiro. */
  reivindicaEntrega(entrada: {
    organizationId: string;
    caseId: string;
    destino: string;
    channelSessionId: string | null;
    caseEventId?: string;
  }): Promise<{ criada: boolean; reivindicada?: boolean; entrega: EntregaDoAviso | null }>;
  atualizaEntrega(orgId: string, entregaId: string, patch: PatchDaEntrega): Promise<void>;
  /** Devolve quantas entregas `pendente` daquele caso viraram `cancelado`. */
  cancelaPendentesDoCaso(orgId: string, caseId: string): Promise<number>;
  carregaCanal(orgId: string, channelSessionId: string): Promise<CanalDoAviso | null>;
  /** O número de destino é de uma conexão ATIVA desta organização AGORA? */
  destinoEhDaPropriaOrganizacao(orgId: string, telefone: string): Promise<boolean>;
  /**
   * O MUNDO do destino dinâmico (#3803): a conversa do caso, o negócio aberto
   * do contato, a carteira e o WhatsApp de cada um deles.
   */
  carregaMundoDoAviso?(entrada: {
    organizationId: string;
    conversationId: string | null;
    contactId: string | null;
  }): Promise<MundoDoAviso>;
  avisaNaCentral(entrada: {
    organizationId: string;
    caseId: string;
    titulo: string;
    corpo: string;
  }): Promise<void>;
  registraEventoDoCaso(entrada: {
    organizationId: string;
    caseId: string;
    kind: "alert_sent";
    actorKind: "system";
    metadata: Record<string, unknown>;
  }): Promise<void>;
  registraJidDoAviso(orgId: string, jid: string): Promise<void>;
  nomeDoContato(orgId: string, contactId: string): Promise<string | null>;
  marcaDaOrganizacao(orgId: string): Promise<{ nome: string; idioma: Idioma }>;
  /**
   * O modelo `modeloId` ainda serve para avisar por esta conexão AGORA
   * (`lib/escalacao/modelo-do-aviso.ts`)? `motivo:
   */
  carregaModeloDoAviso?(
    orgId: string,
    channelSessionId: string,
    modeloId: string,
  ): Promise<AvaliacaoDoModelo>;
}

/** A porta do transporte — três perguntas, nenhuma delas "qual provedor é este?". */
export interface TransporteDoAviso {
  configurado(organizationId: string, canal: CanalDoAviso): Promise<boolean>;
  /** `null` = não há endereço possível para este número neste canal. */
  resolveDestino(
    organizationId: string,
    canal: CanalDoAviso,
    telefone: string,
  ): Promise<string | null>;
  /** Sem `opcoes.modelo`, o aviso sai como texto livre — o de sempre. */
  envia(
    organizationId: string,
    canal: CanalDoAviso,
    to: string,
    body: string,
    opcoes?: OpcoesDoEnvioDoAviso,
  ): Promise<{ externalId: string | null }>;
}

/** Como o aviso sai, quando não é texto livre. */
export interface OpcoesDoEnvioDoAviso {
  modelo?: ModeloDoAviso | null;
}

export type DecisaoDePacing =
  | { liberado: true }
  | { liberado: false; motivo: "espacamento" | "teto_diario"; liberaEm: Date };

export interface PacingDoAviso {
  decide(orgId: string, channelSessionId: string, agora: Date): Promise<DecisaoDePacing>;
  registraEnvio(orgId: string, channelSessionId: string, quando: Date): Promise<void>;
}

export interface AvisoDeps {
  db: AvisoDb;
  transporte: TransporteDoAviso;
  pacing: PacingDoAviso;
  clock: () => Date;
  /**
   * `env.NEXT_PUBLIC_APP_URL` já LIDO pelo chamador. O módulo não importa
   * `@/lib/env` no topo de propósito:
   */
  urlPublica: string;
  origemDoDreno: () => "worker" | "request";
  /** Fire-and-forget: auditar nunca pode segurar o aviso. */
  audita: (entrada: {
    action: "ai.case_alert_sent" | "ai.case_alert_failed";
    organizationId: string;
    caseId: string;
    metadata: Record<string, unknown>;
  }) => void;
}

export interface DesfechoDoAviso {
  /** NUNCA `error` — ver o cabeçalho. */
  status: "ok" | "skipped" | "retry";
  detail: string;
  retry_at?: string;
}

function skipped(detail: string): DesfechoDoAviso {
  return { status: "skipped", detail };
}
function retry(quando: Date, detail: string): DesfechoDoAviso {
  return { status: "retry", detail, retry_at: quando.toISOString() };
}
function textoOuNulo(v: unknown): string | null {
  return typeof v === "string" && v.trim().length > 0 ? v : null;
}

/**
 * PARA QUEM vai este aviso (#3803) — a decisão, com o mundo só quando ele é
 * necessário.
 */
async function destinoDoEnvio(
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

/** `true` quando dá para AFIRMAR que o evento passou do teto. */
function passouDoTeto(row: EventRow, agora: Date): boolean {
  if (!row.created_at) return false;
  const emitido = Date.parse(row.created_at);
  if (Number.isNaN(emitido)) return false;
  return agora.getTime() - emitido > IDADE_MAXIMA_DO_EVENTO_MS;
}

/** A frase de gente do erro, para o corpo do item da Central. */
function fraseDoErro(codigo: ErroDaEntregaDeAviso): string {
  return FRASE_DO_ERRO_DO_AVISO[codigo];
}

/** Aplica UMA linha de `ai.case_opened`, `ai.case_updated` ou `ai.case_closed`. */
export async function aplicaAvisoDeCaso(
  deps: AvisoDeps,
  row: EventRow,
): Promise<DesfechoDoAviso> {
  const agora = deps.clock();
  const orgId = row.organization_id;
  const caseId = textoOuNulo(row.payload.case_id);

  // ── O laço fecha: caso fechado cancela o que estava represado ────────────
  if (row.event_type === EVENTO_CASO_FECHADO) {
    if (!caseId) return skipped("payload_incompleto");
    const canceladas = await deps.db.cancelaPendentesDoCaso(orgId, caseId);
    return canceladas > 0
      ? { status: "ok", detail: `cancelado=${canceladas}` }
      : skipped("nada_pendente");
  }
  const atualizacao = row.event_type === EVENTO_CASO_ATUALIZADO;
  if (row.event_type !== EVENTO_CASO_ABERTO && !atualizacao) return skipped("evento_ignorado");
  const caseEventId = atualizacao ? textoOuNulo(row.payload.case_event_id) : null;
  const configRevision = atualizacao ? textoOuNulo(row.payload.config_revision) : null;
  if (atualizacao && (!caseEventId || !configRevision)) return skipped("atualizacao_sem_vinculo");

  // O atalho de desenvolvimento (`acelerarPipelineDeEventos`) roda o dreno
  // dentro do webhook de mensagem, para o follow-up não esperar o relógio.
  if (deps.origemDoDreno() === "request") {
    return retry(
      new Date(agora.getTime() + ADIAMENTO_DO_DRENO_EM_REQUEST_MS),
      "adiado: dreno dentro do webhook",
    );
  }

  // ── 1. O evento descreve o fato que este consumidor espera? ──────────────
  if (!caseId) return skipped("payload_incompleto");

  // ── 2. Configuração — o caminho de toda instalação que nunca ligou ───────
  const cfg = await deps.db.carregaConfig(orgId);
  if (!cfg || !cfg.ligado || !cfg.channel_session_id) {
    if (atualizacao) await deps.db.cancelaAtualizacao?.(orgId, caseId, caseEventId!);
    return skipped("sem_configuracao");
  }
  const channelSessionId = cfg.channel_session_id;

  // ── 3. Teto de idade do EVENTO ───────────────────────────────────────────
  if (passouDoTeto(row, agora)) {
    if (atualizacao) await deps.db.cancelaAtualizacao?.(orgId, caseId, caseEventId!, "expirou");
    return skipped("evento_velho");
  }

  // ── 4. O caso ainda merece aviso? ────────────────────────────────────────
  const caso = await deps.db.carregaCaso(orgId, caseId);
  if (!caso) return skipped("caso_inexistente");
  if (!ORIGENS_ACEITAS.has(caso.source ?? "")) return skipped(`origem_nao_aceita:${caso.source}`);
  if (!STATUS_ABERTOS.has(caso.status)) return skipped(`caso_fechado:${caso.status}`);

  const fato = atualizacao && caseEventId && configRevision
    ? await deps.db.carregaAtualizacao?.(orgId, caseId, caseEventId, configRevision)
    : null;
  if (atualizacao && (!fato || fato.conversationId !== caso.conversation_id ||
      fato.conversationId !== row.payload.conversation_id || fato.contactId !== row.payload.contact_id)) {
    await deps.db.cancelaAtualizacao?.(orgId, caseId, caseEventId!);
    return skipped("atualizacao_superada");
  }

  // Antes da reivindicação e por uma razão de chave: `destino` faz parte da
  // chave de entrega (`entregas_de_aviso_abertura_unica` na abertura …
  const contactId = textoOuNulo(row.payload.contact_id);
  const destino: DestinoDoAviso = await destinoDoEnvio(deps, orgId, cfg, caso.conversation_id, contactId);
  // Sem número não há aviso: `sem_destino` é a resposta honesta (a coluna é
  // `not null` com CHECK, então este ramo só existe para uma linha torta — e …
  if (!destino.telefone) {
    if (atualizacao) await deps.db.cancelaAtualizacao?.(orgId, caseId, caseEventId!);
    return skipped("sem_destino");
  }
  const numeroDoAviso = destino.telefone;

  // ── 5. REIVINDICA antes de tocar a rede ──────────────────────────────────
  const { criada, reivindicada, entrega } = await deps.db.reivindicaEntrega({
    organizationId: orgId,
    caseId,
    destino: numeroDoAviso,
    channelSessionId,
    ...(caseEventId ? { caseEventId } : {}),
  });
  if (!entrega) return skipped("reivindicacao_sem_linha");

  if (!criada) {
    // O `23505` chegou: outro processo já tem esta entrega.
    if (entrega.status !== "pendente") return skipped(`ja_resolvido:${entrega.status}`);
    if (entrega.tentativas >= TETO_ABSOLUTO_DE_TENTATIVAS) {
      return await condena(deps, orgId, caso, entrega, "indeterminado", null, agora);
    }
    const desdeOToque = agora.getTime() - Date.parse(entrega.updated_at);
    if (!reivindicada && desdeOToque >= 0 && desdeOToque < JANELA_DE_REIVINDICACAO_MS) {
      return retry(
        new Date(agora.getTime() + JANELA_DE_REIVINDICACAO_MS),
        "another round is sending this notification",
      );
    }
  }

  // ── 6. Validade da entrega ───────────────────────────────────────────────
  const idadeDaEntrega = agora.getTime() - Date.parse(entrega.created_at);
  if (Number.isFinite(idadeDaEntrega) && idadeDaEntrega > VALIDADE_DA_ENTREGA_MS) {
    return await condena(deps, orgId, caso, entrega, "expirou", null, agora, "cancelado");
  }

  // Vem DEPOIS da reivindicação de propósito: o cancelamento precisa de uma
  // linha para morar.
  if (contactId && (await deps.db.contatoAnonimizado(orgId, contactId))) {
    await deps.db.atualizaEntrega(orgId, entrega.id, {
      status: "cancelado",
      erro_codigo: "titular_anonimizado",
    });
    return skipped("titular_anonimizado");
  }

  const tentativas = entrega.tentativas + 1;

  // ── 8. O canal ───────────────────────────────────────────────────────────
  const canal = await deps.db.carregaCanal(orgId, channelSessionId);
  if (!canal || canal.archived_at) {
    return await condena(deps, orgId, caso, entrega, "canal_arquivado", null, agora);
  }
  // Pausado não é `canal_desconectado`: esperar não resolve, só o operador retomando.
  if (canal.desativado) {
    return await condena(deps, orgId, caso, entrega, "canal_desativado", null, agora);
  }
  // A conexão que só manda modelo serve quando a configuração escolheu um
  // modelo aprovado DELA, com uma variável (migration 9094).
  let modelo: ModeloDoAviso | null = null;
  if (!canal.aceitaMensagemLivre) {
    if (cfg.modelo_id && deps.db.carregaModeloDoAviso) {
      const avaliacao = await deps.db.carregaModeloDoAviso(orgId, channelSessionId, cfg.modelo_id);
      // Leitura que falhou não é modelo que não serve: condenar aqui perderia
      // o aviso por um engasgo do banco.
      if (!avaliacao.ok && avaliacao.motivo === "indeterminado") {
        if (tentativas >= TETO_DE_TENTATIVAS_DE_ENVIO) {
          return await condena(deps, orgId, caso, entrega, "indeterminado", null, agora);
        }
        await deps.db.atualizaEntrega(orgId, entrega.id, { tentativas, erro_codigo: "indeterminado" });
        return retry(new Date(agora.getTime() + ADIAMENTO_DO_CANAL_MS), "notification template not checked");
      }
      modelo = avaliacao.ok ? avaliacao.modelo : null;
    }
    if (!modelo) {
      return await condena(deps, orgId, caso, entrega, "canal_nao_aceita_aviso_livre", null, agora);
    }
  }
  if (canal.status !== "WORKING") {
    if (tentativas >= TETO_DE_TENTATIVAS_DO_CANAL) {
      return await condena(deps, orgId, caso, entrega, "canal_desconectado", canal.status, agora);
    }
    await deps.db.atualizaEntrega(orgId, entrega.id, { tentativas, erro_codigo: "canal_desconectado" });
    return retry(new Date(agora.getTime() + ADIAMENTO_DO_CANAL_MS), `canal ${canal.status}`);
  }

  // ── 9. O link precisa abrir no celular de outra pessoa ───────────────────
  if (!urlPublicaUsavel(deps.urlPublica)) {
    return await condena(deps, orgId, caso, entrega, "sem_endereco_publico", null, agora);
  }

  // ── 10. O transporte desta instalação está de pé? ────────────────────────
  if (!(await deps.transporte.configurado(orgId, canal))) {
    if (tentativas >= TETO_DE_TENTATIVAS_DE_ENVIO) {
      return await condena(deps, orgId, caso, entrega, "transporte_ausente", null, agora);
    }
    await deps.db.atualizaEntrega(orgId, entrega.id, { tentativas, erro_codigo: "transporte_ausente" });
    return retry(new Date(agora.getTime() + ADIAMENTO_DO_CANAL_MS), "transport down");
  }

  // ── 11. Espaçamento e teto diário — SEM a janela de horário ──────────────
  const pacing = await deps.pacing.decide(orgId, channelSessionId, agora);
  if (!pacing.liberado) {
    // O teto diário grava o código PRÓPRIO: sem ele, um número em warm-up (cap
    // de 20/dia) veria os avisos expirarem como `expirou` genérico, mandando …
    await deps.db.atualizaEntrega(orgId, entrega.id, {
      erro_codigo: pacing.motivo === "teto_diario" ? "teto_diario_do_numero" : null,
    });
    return retry(pacing.liberaEm, `pacing:${pacing.motivo}`);
  }

  // `fn_definir_aviso_de_caso` recusa um número de conexão DA PRÓPRIA
  // ORGANIZAÇÃO — é o laço robô-com-robô.
  if (await deps.db.destinoEhDaPropriaOrganizacao(orgId, numeroDoAviso)) {
    return await condena(
      deps,
      orgId,
      caso,
      entrega,
      "destino_da_propria_organizacao",
      null,
      agora,
    );
  }

  // ── 12. O destino ────────────────────────────────────────────────────────
  const to = await deps.transporte.resolveDestino(orgId, canal, numeroDoAviso);
  if (!to) {
    return await condena(deps, orgId, caso, entrega, "destino_invalido", null, agora);
  }

  // ── 13. O texto ──────────────────────────────────────────────────────────
  const marca = await deps.db.marcaDaOrganizacao(orgId);
  const nome = contactId ? await deps.db.nomeDoContato(orgId, contactId) : null;
  const body = montarAvisoDeCaso({
    marca: marca.nome,
    idioma: marca.idioma,
    kind: caso.kind,
    source: caso.source,
    title: caso.title,
    summary: caso.summary,
    blocker: caso.blocker,
    caseId: caso.id,
    nomeDoCliente: nome,
    link: linkDoCaso(deps.urlPublica, caso.id),
    // RESPONDER/PERGUNTAR só é reconhecido quando chega do número interno de
    // aviso (`resposta-whatsapp-ao-caso.ts`).
    respostaWhatsappHabilitada: cfg.resposta_whatsapp_habilitada && destino.origem === "numero_da_empresa",
    ...(fato && caseEventId ? { atualizacao: { ...fato, eventId: caseEventId } } : {}),
  });

  // Última fotografia antes da rede. Nenhum lock permanece aberto no transporte.
  const cfgAgora = await deps.db.carregaConfig(orgId);
  const casoAgora = await deps.db.carregaCaso(orgId, caseId);
  const destinoAgora = cfgAgora
    ? await destinoDoEnvio(deps, orgId, cfgAgora, caso.conversation_id, contactId)
    : null;
  if (!cfgAgora?.ligado || cfgAgora.channel_session_id !== channelSessionId ||
      destinoAgora?.telefone !== numeroDoAviso || destinoAgora.origem !== destino.origem ||
      cfgAgora.resposta_whatsapp_habilitada !== cfg.resposta_whatsapp_habilitada ||
      !casoAgora || !STATUS_ABERTOS.has(casoAgora.status) ||
      (atualizacao && !(await deps.db.carregaAtualizacao?.(orgId, caseId, caseEventId!, configRevision!)))) {
    await deps.db.atualizaEntrega(orgId, entrega.id, { status: "cancelado", erro_codigo: null });
    return skipped("envio_superado");
  }

  // ── 14. O transporte ─────────────────────────────────────────────────────
  let externalId: string | null = null;
  try {
    const resposta = modelo
      ? await deps.transporte.envia(orgId, canal, to, body, { modelo })
      : await deps.transporte.envia(orgId, canal, to, body);
    externalId = resposta.externalId;
  } catch (err) {
    const causa = err instanceof Error ? err.message : String(err);
    if (tentativas >= TETO_DE_TENTATIVAS_DE_ENVIO) {
      return await condena(deps, orgId, caso, entrega, "falha_no_envio", causa, agora);
    }
    await deps.db.atualizaEntrega(orgId, entrega.id, {
      tentativas,
      erro_codigo: "falha_no_envio",
      erro_detalhe: causa.slice(0, 300),
    });
    return retry(new Date(agora.getTime() + ADIAMENTO_DO_CANAL_MS), "sending refused");
  }

  // Daqui para baixo TUDO falha ABERTO: a mensagem já está no celular de
  // alguém, e derrubar o handler depois do envio produziria aviso em dobro na …
  await deps.db.atualizaEntrega(orgId, entrega.id, {
    status: "enviado",
    tentativas,
    erro_codigo: null,
    erro_detalhe: null,
    external_id: externalId,
    // O TEXTO NUNCA É GUARDADO — só o resumo criptográfico dele.
    corpo_hash: createHash("sha256").update(body).digest("hex"),
    enviado_em: agora.toISOString(),
  });

  await depoisDoEnvio(deps, orgId, channelSessionId, caso, entrega, to, agora, {
    // O JID é a memória do corte da INGESTÃO do número da empresa.
    registraJid: destino.origem === "numero_da_empresa",
  });

  deps.audita({
    action: "ai.case_alert_sent",
    organizationId: orgId,
    caseId: caso.id,
    metadata: { entrega_id: entrega.id, canal: channelSessionId, tentativas },
  });

  return { status: "ok", detail: `sent channel=${channelSessionId} attempts=${tentativas}` };
}

/** O que vem DEPOIS do envio, e por que nada aqui pode lançar. */
async function depoisDoEnvio(
  deps: AvisoDeps,
  orgId: string,
  channelSessionId: string,
  caso: CasoDoAviso,
  entrega: EntregaDoAviso,
  to: string,
  agora: Date,
  opcoes: { registraJid: boolean },
): Promise<void> {
  try {
    await deps.pacing.registraEnvio(orgId, channelSessionId, agora);
  } catch (err) {
    logger.warn("[aviso-de-caso] envio não contabilizado no pacing", {
      organizationId: orgId,
      channelSessionId,
      causa: err instanceof Error ? err.message : String(err),
    });
  }
  if (opcoes.registraJid) {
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
      caseId: caso.id,
      kind: "alert_sent",
      actorKind: "system",
      // `destino_mascarado` e nunca o número: a linha do tempo do caso é lida
      // por qualquer atendente, e o telefone do plantão não é assunto dele.
      metadata: { entrega_id: entrega.id, destino_mascarado: mascara(entrega.destino) },
    });
  } catch (err) {
    logger.warn("[aviso-de-caso] linha do tempo do caso não registrou o aviso", {
      organizationId: orgId,
      causa: err instanceof Error ? err.message : String(err),
    });
  }
}

/** Os quatro últimos dígitos, e só. */
export function mascara(telefone: string): string {
  const d = telefone.replace(/\D/g, "");
  return d.length <= 4 ? "••••" : `••••${d.slice(-4)}`;
}

/** A falha DEFINITIVA: grava o desfecho, abre o item na Central e audita. */
async function condena(
  deps: AvisoDeps,
  orgId: string,
  caso: CasoDoAviso,
  entrega: EntregaDoAviso,
  codigo: ErroDaEntregaDeAviso,
  detalhe: string | null,
  agora: Date,
  status: "falhou" | "cancelado" = "falhou",
): Promise<DesfechoDoAviso> {
  await deps.db.atualizaEntrega(orgId, entrega.id, {
    status,
    tentativas: entrega.tentativas + 1,
    erro_codigo: codigo,
    erro_detalhe: detalhe ? detalhe.slice(0, 300) : null,
  });

  try {
    await deps.db.avisaNaCentral({
      organizationId: orgId,
      caseId: caso.id,
      titulo: "A conversation alert didn't reach the team's WhatsApp",
      // A frase de gente, nunca o código cru. Quem lê a Central não sabe o que
      // é `canal_nao_aceita_aviso_livre`, e não precisa saber.
      corpo: `${fraseDoErro(codigo)} The conversation is still waiting in the queue.`,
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
    caseId: caso.id,
    // NUNCA o número inteiro, NUNCA o corpo: `api_audit_log` é append-only e o
    // que entra ali não sai pela cascata de LGPD.
    metadata: {
      entrega_id: entrega.id,
      erro_codigo: codigo,
      destino_mascarado: mascara(entrega.destino),
      quando: agora.toISOString(),
    },
  });

  return skipped(`${status}:${codigo}`);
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

    /**
     * O mundo do destino dinâmico (#3803) — a MESMA função que o aviso de
     * proposta usa (`lib/escalacao/membros-do-aviso`), para que as duas rotas …
     */
    async carregaMundoDoAviso({ organizationId, conversationId, contactId }) {
      const { carregaMundoDoAviso } = await import("@/lib/escalacao/membros-do-aviso");
      return carregaMundoDoAviso(admin, { organizationId, conversationId, contactId });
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

    async cancelaAtualizacao(orgId, caseId, eventId, erro) {
      const pendente = (patch: PatchDaEntrega) => admin.from("entregas_de_aviso_de_caso")
        .update(patch)
        .eq("organization_id", orgId).eq("case_id", caseId)
        .eq("update_event_id", eventId).eq("status", "pendente");
      // O código novo só entra onde não havia nenhum: `expirou` por cima de
      // `teto_diario_do_numero` mandaria quem investiga procurar defeito onde há …
      if (erro) {
        const { error } = await pendente({ status: "cancelado", erro_codigo: erro }).is("erro_codigo", null);
        if (error) throw new Error(error.message);
      }
      const { error } = await pendente({ status: "cancelado" });
      if (error) throw new Error(error.message);
    },

    async carregaAtualizacao(orgId, caseId, eventId, configRevision) {
      const { data, error } = await admin.rpc("fn_ler_retorno_de_caso", {
        p_org: orgId, p_case: caseId, p_event: eventId, p_config_revision: configRevision,
      });
      if (error) throw new Error(error.message);
      return data as { info: string; ask: string; contactId: string; conversationId: string } | null;
    },

    async reivindicaEntrega({ organizationId, caseId, destino, channelSessionId, caseEventId }) {
      const { data, error } = await admin
        .from("entregas_de_aviso_de_caso")
        .insert({
          organization_id: organizationId,
          case_id: caseId,
          destino,
          channel_session_id: channelSessionId,
          status: "pendente",
          update_event_id: caseEventId ?? null,
        })
        .select("id, organization_id, case_id, destino, status, tentativas, created_at, updated_at")
        .maybeSingle();

      if (!error) return { criada: true, entrega: (data as EntregaDoAviso | null) ?? null };
      // 23505 = um dos dois índices parciais: `entregas_de_aviso_abertura_unica`
      // (caso + destino, `update_event_id` nulo) ou …
      if (error.code !== "23505") throw new Error(error.message);

      const query = admin
        .from("entregas_de_aviso_de_caso")
        .select("id, organization_id, case_id, destino, status, tentativas, created_at, updated_at")
        .eq("organization_id", organizationId)
        .eq("case_id", caseId)
        .eq("destino", destino);
      const relida = await (caseEventId ? query.eq("update_event_id", caseEventId) : query.is("update_event_id", null)).maybeSingle();
      if (relida.error) throw new Error(relida.error.message);
      const anterior = (relida.data as EntregaDoAviso | null) ?? null;
      // Lease vencido precisa de CAS: dois drenos não podem retomar a mesma linha.
      if (anterior?.status === "pendente" && Date.now() - Date.parse(anterior.updated_at) >= JANELA_DE_REIVINDICACAO_MS) {
        const retomada = await admin.from("entregas_de_aviso_de_caso")
          .update({ updated_at: new Date().toISOString() })
          .eq("organization_id", organizationId).eq("id", anterior.id)
          .eq("status", "pendente").eq("updated_at", anterior.updated_at)
          .select("id, organization_id, case_id, destino, status, tentativas, created_at, updated_at").maybeSingle();
        if (retomada.error) throw new Error(retomada.error.message);
        if (retomada.data) return { criada: false, reivindicada: true, entrega: retomada.data as EntregaDoAviso };
        return { criada: false, entrega: { ...anterior, updated_at: new Date().toISOString() } };
      }
      return { criada: false, entrega: anterior };
    },

    async atualizaEntrega(orgId, entregaId, patch) {
      const { error } = await admin
        .from("entregas_de_aviso_de_caso")
        .update(patch)
        .eq("organization_id", orgId)
        .eq("id", entregaId);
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
      const linha = data as {
        id: string;
        status: string;
        archived_at: string | null;
        provider: string | null;
        metadata: unknown;
      };
      // A capacidade é resolvida em `lib/channels/` — este módulo nunca conhece
      // provedor.
      const { capabilitiesOf, transportaMensagem } = await import("@/lib/channels/capabilities");
      let aceita = false;
      if (transportaMensagem(linha.provider)) {
        try {
          aceita = capabilitiesOf(linha.provider as never).freeformOutsideWindow;
        } catch {
          aceita = false;
        }
      }
      return {
        id: linha.id,
        status: linha.status,
        archived_at: linha.archived_at,
        aceitaMensagemLivre: aceita,
        desativado: canalDesativado(linha.metadata),
      };
    },

    /**
     * A regra única de `modelo-do-aviso.ts`. O import é TARDIO pelo mesmo motivo
     * das capacidades acima:
     */
    async carregaModeloDoAviso(orgId, channelSessionId, modeloId) {
      const { carregarModeloDoAviso } = await import("./modelo-do-aviso");
      return carregarModeloDoAviso(admin, { organizationId: orgId, channelSessionId, modeloId });
    },

    /** A MESMA pergunta que `fn_definir_aviso_de_caso` faz, feita de novo. */
    async destinoEhDaPropriaOrganizacao(orgId, telefone) {
      const variantes = phoneLookupVariants(telefone).map((v) => v.replace(/\D/g, ""));
      if (variantes.length === 0) return false;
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
        (linha) =>
          linha.phone_number !== null &&
          // Mesma normalização do SQL: só dígitos, dos dois lados.
          variantes.includes(linha.phone_number.replace(/\D/g, "")),
      );
    },

    async avisaNaCentral({ organizationId, caseId, titulo, corpo }) {
      // Um item ABERTO por caso: enquanto o anterior não for resolvido, não
      // nasce outro. Mesmo padrão do `case-stale-watcher`.
      const { data: jaTem } = await admin
        .from("agent_inbox_items")
        .select("id")
        .eq("organization_id", organizationId)
        .eq("kind", "aviso_de_caso_nao_entregue")
        .eq("ref_id", caseId)
        .eq("status", "open")
        .maybeSingle();
      if (jaTem) return;

      const { error } = await admin.from("agent_inbox_items").insert({
        organization_id: organizationId,
        kind: "aviso_de_caso_nao_entregue",
        // `warn` e não `critical`: há um cliente esperando, mas nada quebrou —
        // o caso continua na fila e visível na tela de Casos.
        severity: "warn",
        title: titulo,
        body: corpo,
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
      const { nomeDoContato } = await import("@/lib/contacts/rotulo-do-contato");
      return nomeDoContato(data as never);
    },

    async marcaDaOrganizacao(orgId) {
      const [{ marcaDaSaida }, { normalizarIdioma }] = await Promise.all([
        import("@/lib/branding/saida"),
        import("@/lib/i18n/idiomas"),
      ]);
      const marca = await marcaDaSaida(orgId, { semMemo: true });
      const { data } = await admin
        .from("organizations")
        .select("locale")
        .eq("id", orgId)
        .maybeSingle();
      return {
        nome: marca.nome,
        idioma: normalizarIdioma((data as { locale?: string | null } | null)?.locale ?? null),
      };
    },
  };
}
