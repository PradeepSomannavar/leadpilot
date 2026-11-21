import { protecaoAgendaSupabase } from "@/lib/agenda/protecao-followup";
import { assertServiceBoundarySupabase } from "@/lib/atendimento/origem";
import { StaleServiceBoundaryError, parseServiceBoundary, assertCurrentServiceBoundary, type ServiceBoundary } from "@/lib/atendimento/fronteira";
/** Gatilho de SILÊNCIO (Task 8.1) — TIME-DRIVEN, não event-driven. */
import type { SupabaseClient } from "@supabase/supabase-js";

import { CONVERSATION_TERMINAL_STATUSES } from "@/lib/schemas";
import {
  decidirElegibilidade,
  montarEstadoDeElegibilidade,
  ttlDaAutorizacaoMs,
} from "@/lib/ai/elegibilidade/gate";
import { logger } from "@/lib/logger";

import { flowGraphSchema } from "./graph-schema";
import { triggerConfigSchema } from "./api-schemas";
import {
  decidirAgenteDoEnrollmentAutomatico,
  noDeGatilhoDoGrafo,
  type FollowupGateDb,
  type NoDeGatilho,
} from "./agent-followup-gate";
import { emPausaDeReentrada, type BaseDaPausa, type FatosDaReentrada } from "./pausa-de-reentrada";
import { contatosQueORetornoSegura, folgaDepoisDoRetorno } from "./retorno-segura-o-fluxo";
import { contatosQueSoResponderamAAutomacao, type CandidatoDoSilencio } from "./resposta-a-automacao";
/**
 * O predicado do índice único `idx_followup_enrollments_one_live` — a lista e
 * a leitura moram em `./inscricao-viva`, a MESMA fonte da condição "contato tem …
 */
import { LOTE_DE_CONTATOS, lerContatosComInscricaoViva, STATUS_VIVOS } from "./inscricao-viva";

export interface SilencePointer {
  id: string;
  organization_id: string;
  active_version_id: string;
  threshold_minutes: number;
  segments: string[];
  /** Pausa antes de recomeçar para quem já encerrou uma inscrição deste fluxo; ausente/0 = sem pausa. */
  reentry_pause_minutes?: number;
  /** Teto do silêncio: só entra quem está calado há MENOS que isto; ausente = sem teto. */
  max_silence_minutes?: number;
  /** De onde a pausa de reentrada conta; ausente = `ultima_mensagem`. */
  reentry_pause_basis?: BaseDaPausa;
  /** Só alcança quem a equipe já respondeu; ausente/`false` = o comportamento de sempre. */
  exige_resposta_da_equipe?: boolean;
  /** Quantas vezes no total o fluxo pode recomeçar para o mesmo contato; ausente = sem teto. */
  max_enrollments_por_contato?: number;
  /** `followup_flow_pointers.handoff_policy`; ausente = `pause` (o default da coluna). */
  handoff_policy?: "pause" | "cancel" | "allow";
}

/** DB surface o sweep precisa — narrow por consumidor (mesma doutrina de `AdminClient`/`ReactivityAdminClient`/`FollowupGateDb`). */
export interface SilenceSweepDb {
  /** Pointers ativos com trigger_config.kind='silence', de TODAS as orgs. */
  loadActiveSilencePointers(): Promise<SilencePointer[]>;
  /**
   * Contact ids da org sem inbound desde `cutoffIso` (inclusive); `segments` vazio = todos.
   * Com `desdeIso`, só quem falou pela última vez DEPOIS dele (o teto do silêncio).
   */
  loadSilentContactIds(orgId: string, cutoffIso: string, segments: string[], desdeIso?: string): Promise<string[]>;
  /**
   * Abre a janela em que a leitura de conversas do silêncio pode ser
   * compartilhada entre ponteiros (#4311).
   */
  iniciarVarreduraDaLeitura?(): void;
  encerrarVarreduraDaLeitura?(): void;
  /**
   * Canal (`conversations.channel_session_id`) da conversa que produziu o
   * silêncio de cada contato — a MESMA que o `insertEnrollment` vai pinar …
   */
  loadCanalDoSilencioso?(orgId: string, contactIds: string[]): Promise<Map<string, string>>;
  /**
   * Contatos que o retorno SEGURA — o agendado vivo e o recém-executado (issue
   * #2907):
   */
  loadContatosComRetornoVivo(orgId: string, folgaMs: number): Promise<Set<string>>;
  /**
   * Dos `contactIds`, os que têm uma inscrição ENCERRADA (`completed`,
   * `cancelled`, `dead`) neste fluxo:
   */
  loadEncerramentosDoFluxo(orgId: string, pointerId: string, contactIds: string[]): Promise<Map<string, FatosDaReentrada>>;
  /**
   * Dos `contactIds`, os que têm uma pessoa no comando da conversa — assumida
   * por alguém da equipe, contato em `force_human` ou IA silenciada agora.
   */
  loadContatosComPessoaNoComando(orgId: string, contactIds: string[]): Promise<Set<string>>;
  /**
   * Dos `contactIds`, os que AINDA NÃO FORAM RESPONDIDOS: na conversa que guarda
   * o inbound mais recente, não há outbound depois dele.
   */
  loadContatosSemRespostaDaEquipe?(orgId: string, contactIds: string[]): Promise<Set<string>>;
  /**
   * Dos `contactIds`, os que só responderam a uma mensagem AUTOMÁTICA nossa —
   * aniversário, lembrete, pesquisa, aviso ou campanha (issue #3720).
   */
  loadContatosQueSoResponderamAAutomacao?(orgId: string, contactIds: string[]): Promise<Set<string>>;
  /**
   * Quantas inscrições deste fluxo cada contato JÁ TEVE (vivas e encerradas) —
   * a conta do teto de repetições. Contato ausente do mapa é zero.
   */
  loadContagemDeInscricoes?(orgId: string, pointerId: string, contactIds: string[]): Promise<Map<string, number>>;
  /** Nó `trigger` do grafo pinado + se o fluxo pede agente; `null` se version/nó não existir. */
  loadTriggerNode(orgId: string, versionId: string): Promise<NoDeGatilho | null>;
  /**
   * Dentre `contactIds`, quais têm um enrollment TERMINAL (completed,
   * cancelled ou dead) deste pointer CONCLUÍDO depois de `cutoffIso` — ainda …
   */
  loadContactIdsEmCooldown(
    orgId: string,
    pointerId: string,
    contactIds: string[],
    cutoffIso: string,
  ): Promise<Set<string>>;
  /**
   * Dos `contactIds`, os que JÁ têm um enrollment VIVO (qualquer fluxo da org —
   * o índice único `idx_followup_enrollments_one_live` é por organização e …
   */
  loadContatosComInscricaoViva(orgId: string, contactIds: string[]): Promise<Set<string>>;
  /** Insere o enrollment nascendo no nó trigger; `inserted:false` = 23505 (já vivo nesse pointer) → skip. */
  insertEnrollment(input: {
    organization_id: string;
    pointer_id: string;
    version_id: string;
    contact_id: string;
    current_node_id: string;
    next_eval_at: string;
    agent_id: string | null;
  }): Promise<{ inserted: boolean }>;
}

export interface SilenceSweepSummary {
  pointers_scanned: number;
  pointers_gated_out: number;
  enrolled: number;
  skipped_existing: number;
  /** Elegível por silêncio, mas com tentativa deste pointer iniciada há menos de `threshold_minutes` — ver o cooldown no cabeçalho do arquivo. */
  skipped_cooldown: number;
  /** Silenciosos que ficaram de fora porque o retorno ainda os segura (agendado ou recém-executado — #2907). */
  skipped_pending_return: number;
  /** Silenciosos que já passaram pelo fluxo e ainda estão na pausa de reentrada. */
  skipped_reentry_pause: number;
  /** Silenciosos cuja conversa tem uma pessoa no comando (fluxo sem `handoff_policy='allow'`). */
  skipped_human_owned: number;
  /** Silenciosos que a equipe ainda não respondeu (só conta com `exige_resposta_da_equipe`). */
  skipped_sem_resposta_da_equipe: number;
  /** Silenciosos cuja última mensagem recebida é RESPOSTA a uma automática nossa (#3720). */
  skipped_resposta_a_automacao: number;
  /** Silenciosos que já bateram o teto de repetições deste fluxo. */
  skipped_teto_de_repeticoes: number;
  /**
   * Silenciosos cujo canal (número da conversa) não tem nenhum agente publicado
   * armando este fluxo (#3852).
   */
  skipped_sem_agente_no_canal: number;
  /**
   * Pointers que FALHARAM nesta varredura (logados e pulados). Um pointer ruim
   * — de uma empresa só — não pode calar a varredura de todas as outras:
   */
  pointers_failed: number;
}

export interface SilenceSweepDeps {
  db: SilenceSweepDb;
  gateDb: FollowupGateDb;
  clock: () => Date;
}

export async function runSilenceSweep(deps: SilenceSweepDeps): Promise<SilenceSweepSummary> {
  const { db, gateDb, clock } = deps;
  const summary: SilenceSweepSummary = {
    pointers_scanned: 0,
    pointers_gated_out: 0,
    enrolled: 0,
    skipped_existing: 0,
    skipped_cooldown: 0,
    skipped_pending_return: 0,
    skipped_reentry_pause: 0,
    skipped_human_owned: 0,
    skipped_sem_resposta_da_equipe: 0,
    skipped_resposta_a_automacao: 0,
    skipped_teto_de_repeticoes: 0,
    skipped_sem_agente_no_canal: 0,
    pointers_failed: 0,
  };

  const pointers = await db.loadActiveSilencePointers();
  summary.pointers_scanned = pointers.length;

  // Memoiza a decisão do agente por (pointer, CANAL) nesta varredura. A query
  // do gate é 1 por org;
  const agentCache = new Map<string, Promise<{ agentId: string | null; barrado: boolean }>>();
  const decidirAgente = (
    orgId: string,
    pointerId: string,
    pedeAgente: boolean,
    canal?: string | null,
  ): Promise<{ agentId: string | null; barrado: boolean }> => {
    const key = `${orgId}:${pointerId}:${pedeAgente ? "1" : "0"}:${canal ?? "-"}`;
    let hit = agentCache.get(key);
    if (!hit) {
      hit = decidirAgenteDoEnrollmentAutomatico(gateDb, orgId, pointerId, pedeAgente, canal);
      agentCache.set(key, hit);
    }
    return hit;
  };

  // #4311: a leitura de conversas do silêncio não depende do ponteiro, só da
  // organização — dentro DESTA varredura ela sai uma vez por org.
  db.iniciarVarreduraDaLeitura?.();

  for (const pointer of pointers) {
    try {
      const trigger = await db.loadTriggerNode(pointer.organization_id, pointer.active_version_id);
      if (!trigger) continue;

      const { agentId, barrado } = await decidirAgente(
        pointer.organization_id,
        pointer.id,
        trigger.pedeAgente,
      );
      if (barrado) {
        summary.pointers_gated_out++;
        continue;
      }

      const cutoffIso = new Date(clock().getTime() - pointer.threshold_minutes * 60_000).toISOString();
      const desdeIso =
        pointer.max_silence_minutes && pointer.max_silence_minutes > pointer.threshold_minutes
          ? new Date(clock().getTime() - pointer.max_silence_minutes * 60_000).toISOString()
          : undefined;
      const contactIds = await db.loadSilentContactIds(pointer.organization_id, cutoffIso, pointer.segments, desdeIso);
      if (contactIds.length === 0) continue;

      // #3852: o número em que cada silencioso conversou. Sem isso, o fluxo do
      // agente A inscrevia lead do número do agente B e escrevia com a persona …
      const canalPorContato =
        (await db.loadCanalDoSilencioso?.(pointer.organization_id, contactIds)) ??
        new Map<string, string>();

      const emCooldown = await db.loadContactIdsEmCooldown(
        pointer.organization_id,
        pointer.id,
        contactIds,
        cutoffIso,
      );
      const nextEvalAt = clock().toISOString();
      const comRetorno = await db.loadContatosComRetornoVivo(
        pointer.organization_id,
        folgaDepoisDoRetorno(pointer.threshold_minutes),
      );
      const pausaMinutos = pointer.reentry_pause_minutes ?? 0;
      const encerramentos =
        pausaMinutos > 0
          ? await db.loadEncerramentosDoFluxo(pointer.organization_id, pointer.id, contactIds)
          : new Map<string, FatosDaReentrada>();
      const comPessoa =
        pointer.handoff_policy !== "allow"
          ? await db.loadContatosComPessoaNoComando(pointer.organization_id, contactIds)
          : new Set<string>();
      // Falha FECHADA de propósito: sem o método no adapter (falso de teste), o
      // `??` trata todo mundo como não respondido e ninguém é inscrito.
      const semRespostaDaEquipe = pointer.exige_resposta_da_equipe
        ? (await db.loadContatosSemRespostaDaEquipe?.(pointer.organization_id, contactIds)) ??
          new Set<string>(contactIds)
        : new Set<string>();
      // #3720: "a resposta dele foi reação à minha automática" — o fluxo de
      // silêncio não é a resposta certa para quem só agradeceu o parabéns. …
      const soResponderamAAutomacao =
        (await db.loadContatosQueSoResponderamAAutomacao?.(pointer.organization_id, contactIds)) ??
        new Set<string>();
      // Teto de repetições: a pausa só ESPAÇA, e quem nunca responde segue
      // elegível para sempre.
      const teto = pointer.max_enrollments_por_contato ?? 0;
      const repeticoes =
        teto > 0
          ? ((await db.loadContagemDeInscricoes?.(pointer.organization_id, pointer.id, contactIds)) ??
            new Map(contactIds.map((id) => [id, teto])))
          : new Map<string, number>();
      const comInscricaoViva = await db.loadContatosComInscricaoViva(pointer.organization_id, contactIds);

      for (const contactId of contactIds) {
        if (comRetorno.has(contactId)) {
          summary.skipped_pending_return++;
          continue;
        }
        if (comPessoa.has(contactId)) {
          summary.skipped_human_owned++;
          continue;
        }
        // Antes do cooldown: não é throttle de tempo, é "este contato nunca
        // devia ter sido considerado". A dívida é NOSSA, não dele.
        if (semRespostaDaEquipe.has(contactId)) {
          summary.skipped_sem_resposta_da_equipe++;
          continue;
        }
        // #3720, e antes do cooldown/teto pela mesma razão do anterior:
        if (soResponderamAAutomacao.has(contactId)) {
          summary.skipped_resposta_a_automacao++;
          continue;
        }
        if (teto > 0 && (repeticoes.get(contactId) ?? 0) >= teto) {
          summary.skipped_teto_de_repeticoes++;
          continue;
        }
        if (emCooldown.has(contactId)) {
          summary.skipped_cooldown++;
          continue;
        }
        if (emPausaDeReentrada(encerramentos.get(contactId), pausaMinutos, clock(), pointer.reentry_pause_basis)) {
          summary.skipped_reentry_pause++;
          continue;
        }
        // O mesmo contador do 23505: quem já está vivo é `skipped_existing`,
        // só que agora sem a tentativa que o banco recusaria.
        if (comInscricaoViva.has(contactId)) {
          summary.skipped_existing++;
          continue;
        }
        // #3852: a decisão do agente é do CANAL desta conversa. Sem canal
        // conhecido, vale a decisão por organização já tomada acima — byte a …
        const canal = canalPorContato.get(contactId) ?? null;
        const decisao =
          canal === null
            ? { agentId, barrado }
            : await decidirAgente(pointer.organization_id, pointer.id, trigger.pedeAgente, canal);
        if (decisao.barrado) {
          summary.skipped_sem_agente_no_canal++;
          continue;
        }
        const { inserted } = await db.insertEnrollment({
          organization_id: pointer.organization_id,
          pointer_id: pointer.id,
          version_id: pointer.active_version_id,
          contact_id: contactId,
          current_node_id: trigger.id,
          next_eval_at: nextEvalAt,
          agent_id: decisao.agentId,
        });
        if (inserted) summary.enrolled++;
        else summary.skipped_existing++;
      }
    } catch (err) {
      summary.pointers_failed++;
      logger.warn("[silence-sweep] pointer falhou — pulado; os demais seguem", {
        organization_id: pointer.organization_id,
        pointer_id: pointer.id,
        error: (err instanceof Error ? err.message : String(err)).slice(0, 160),
      });
    }
  }

  db.encerrarVarreduraDaLeitura?.();

  return summary;
}

type ContactEmbed =
  | {
      tags: string[] | null;
      is_blocked: boolean | null;
      ai_authorized_at: string | null;
      phone_number: string | null;
      force_human: boolean | null;
      /** A marca permanente "sempre atendimento humano" (issue 2379). */
      ai_opt_out: boolean | null;
    }
  | null;

/**
 * Uma linha da consulta de conversas do silêncio (#4311) — o formato que
 * `consultarConversasDoSilencio` traz do PostgREST, com os embeds que a …
 */
type LinhaDaConversa = {
  id: string; service_revision: number; current_demanda_id: string | null; demandas: { revision: number; fechada_em: string | null } | null;
  status: string; messages: Array<ServiceBoundary & { sent_at: string }>;
  assignee_kind?: string | null; bot_silenced_until?: string | null;
  contact_id: string;
  last_inbound_at: string;
  channel_session_id?: string | null;
  last_outbound_at?: string | null;
  contacts: ContactEmbed;
  sessao: { metadata: Record<string, unknown> | null } | null;
  organizations: { status: string | null; settings?: unknown } | null;
};

/** Estados em que a inscrição ACABOU — os que contam para a pausa de reentrada. */
const STATUS_ENCERRADOS = ["completed", "cancelled", "dead"] as const;
/*
 * `LOTE_DE_CONTATOS` vem de `./inscricao-viva` — o lote é o mesmo da leitura da
 * inscrição viva, e duas constantes seriam duas respostas para "quantos por …
 */
/** Teto de linhas por resposta do PostgREST (`max-rows`); páginas maiores voltam cortadas em silêncio. */
const PAGINA_DE_INSCRICOES = 1000;

/** Production adapter: `SilenceSweepDb` sobre o client service-role real. */
export function createSupabaseSilenceSweepDb(admin: SupabaseClient): SilenceSweepDb {
  const origins = new Map<string, ServiceBoundary>();
  // Fatos da conversa MAIS RECENTE de cada silencioso, lidos na mesma consulta
  // de `loadSilentContactIds` — as duas leituras abaixo não voltam ao banco por eles.
  const ultimaMensagem = new Map<string, number>();
  const pessoaNoComando = new Set<string>();
  const semRespostaDaEquipe = new Set<string>();
  // #3852: número da conversa que produziu o silêncio, por contato — lido na
  // MESMA consulta de `loadSilentContactIds`, servido sem ida nova ao banco.
  const canalDoContato = new Map<string, string>();
  // #4311 — as conversas da organização, UMA leitura por VARREDURA.
  let varreduraDaLeituraAberta = false;
  let conversasPorOrg = new Map<string, Promise<LinhaDaConversa[]>>();
  const carregarConversas = (orgId: string): Promise<LinhaDaConversa[]> => {
    if (!varreduraDaLeituraAberta) return consultarConversasDoSilencio(admin, orgId);
    const emCache = conversasPorOrg.get(orgId);
    if (emCache) return emCache;
    const leitura = consultarConversasDoSilencio(admin, orgId);
    conversasPorOrg.set(orgId, leitura);
    void leitura.catch(() => {
      if (conversasPorOrg.get(orgId) === leitura) conversasPorOrg.delete(orgId);
    });
    return leitura;
  };
  return {
    iniciarVarreduraDaLeitura() {
      varreduraDaLeituraAberta = true;
      conversasPorOrg = new Map();
    },
    encerrarVarreduraDaLeitura() {
      varreduraDaLeituraAberta = false;
      conversasPorOrg = new Map();
    },
    async loadActiveSilencePointers() {
      const { data, error } = await admin
        .from("followup_flow_pointers")
        .select("id, organization_id, active_version_id, trigger_config, surface, handoff_policy")
        .eq("status", "active")
        .not("active_version_id", "is", null);
      if (error) throw new Error(error.message);

      const pointers: SilencePointer[] = [];
      for (const row of (data ?? []) as Array<{
        id: string;
        organization_id: string;
        active_version_id: string | null;
        trigger_config: unknown;
        surface?: string | null;
        handoff_policy?: string | null;
      }>) {
        // Roteiro de atendimento (0394) é do turno, nunca do relógio: o banco
        // já o prende em gatilho manual, e este corte é a segunda porta.
        if (!row.active_version_id || row.surface === "atendimento") continue;
        const parsed = triggerConfigSchema.safeParse(row.trigger_config);
        if (!parsed.success || parsed.data.kind !== "silence") continue;
        pointers.push({
          id: row.id,
          organization_id: row.organization_id,
          active_version_id: row.active_version_id,
          threshold_minutes: parsed.data.params.threshold_minutes,
          segments: parsed.data.params.segments ?? [],
          reentry_pause_minutes: parsed.data.params.reentry_pause_minutes ?? 0,
          ...(parsed.data.params.max_silence_minutes ? { max_silence_minutes: parsed.data.params.max_silence_minutes } : {}),
          ...(parsed.data.params.reentry_pause_basis ? { reentry_pause_basis: parsed.data.params.reentry_pause_basis } : {}),
          ...(parsed.data.params.exige_resposta_da_equipe ? { exige_resposta_da_equipe: true } : {}),
          ...(parsed.data.params.max_enrollments_por_contato
            ? { max_enrollments_por_contato: parsed.data.params.max_enrollments_por_contato }
            : {}),
          handoff_policy:
            row.handoff_policy === "allow" || row.handoff_policy === "cancel" ? row.handoff_policy : "pause",
        });
      }
      return pointers;
    },

    async loadSilentContactIds(orgId, cutoffIso, segments, desdeIso) {
      // last_inbound_at é POR CONVERSA; o enrollment é POR CONTATO — reduz
      // client-side pro MAIS RECENTE `last_inbound_at` entre as conversas do …
      const data = await carregarConversas(orgId);
      const cutoff = new Date(cutoffIso).getTime();
      const desde = desdeIso ? new Date(desdeIso).getTime() : null;
      const agora = new Date();
      const ttlMs = ttlDaAutorizacaoMs(process.env);
      const latest = new Map<
        string,
        {
          boundary: ServiceBoundary;
          at: number;
          tags: string[];
          blocked: boolean;
          permitidoPeloGate: boolean;
          pessoaNoComando: boolean;
          respondido: boolean;
          /** Número da conversa do inbound vencedor — a que o enrollment pinará (#3852). */
          canal: string | null;
        }
      >();
      for (const row of data) {
        const source = row.messages?.[0];
        const boundary = parseServiceBoundary(source);
        if (!source || !boundary) continue;
        try {
          assertCurrentServiceBoundary(boundary, { organization_id: orgId, contact_id: row.contact_id,
            conversation_id: row.id, service_revision: row.service_revision, demanda_id: row.current_demanda_id,
            demanda_revision: row.demandas?.revision ?? null, status: row.status, demanda_fechada_em: row.demandas?.fechada_em ?? null });
        } catch { continue; }
        const at = new Date(source.sent_at).getTime();
        const prev = latest.get(row.contact_id);
        if (!prev || at > prev.at) {
          const metadata = row.sessao?.metadata ?? {};
          const acesso = decidirElegibilidade(
            montarEstadoDeElegibilidade({
              orgStatus: row.organizations?.status ?? null,
              canalDesativado: metadata.disabled,
              aiGate: metadata.ai_gate,
              aiGateMode: metadata.ai_gate_mode,
              aiTestPhoneNumbers: metadata.ai_test_phone_numbers,
              contactPhoneNumber: row.contacts?.phone_number ?? null,
              forceHuman: false,
              // A marca PERMANENTE (issue 2379) entra na MESMA decisão:
              aiOptOut: row.contacts?.ai_opt_out ?? false,
              assigneeKind: null,
              // O sweep responde por CONTATO (não por conversa) e passa
              // `assigneeKind:
              metadataDaConversa: null,
              botSilencedUntil: null,
              aiAuthorizedAt: row.contacts?.ai_authorized_at ?? null,
              contactTags: row.contacts?.tags ?? null,
              orgSettings: row.organizations?.settings,
              agora,
              ttlMs,
            }),
          );
          latest.set(row.contact_id, {
            boundary, at,
            tags: row.contacts?.tags ?? [],
            blocked: row.contacts?.is_blocked ?? false,
            permitidoPeloGate: acesso.permite,
            // Os três vetos que valem sempre no atendimento (`decidirElegibilidade`),
            // lidos à parte:
            respondido:
              row.last_outbound_at != null && Date.parse(row.last_outbound_at) > at,
            pessoaNoComando:
              row.assignee_kind === "user" ||
              row.contacts?.force_human === true ||
              row.contacts?.ai_opt_out === true ||
              (row.bot_silenced_until != null && Date.parse(row.bot_silenced_until) > agora.getTime()),
            canal:
              typeof row.channel_session_id === "string" && row.channel_session_id.length > 0
                ? row.channel_session_id
                : null,
          });
        }
      }

      const silentIds: string[] = [];
      for (const [contactId, v] of latest) {
        if (v.blocked) continue;
        // A mesma regra do atendimento de entrada vale antes de criar o
        // enrollment: no pré-go-live só testadores avançam;
        if (!v.permitidoPeloGate) continue;
        if (v.at > cutoff) continue; // conversou depois do corte — não é silêncio
        if (desde !== null && v.at < desde) continue; // silêncio antigo demais para este fluxo
        if (segments.length > 0 && !segments.some((s) => v.tags.includes(s))) continue;
        silentIds.push(contactId);
        origins.set(`${orgId}:${contactId}`, v.boundary);
        ultimaMensagem.set(`${orgId}:${contactId}`, v.at);
        if (v.respondido) semRespostaDaEquipe.delete(`${orgId}:${contactId}`);
        else semRespostaDaEquipe.add(`${orgId}:${contactId}`);
        if (v.canal) canalDoContato.set(`${orgId}:${contactId}`, v.canal);
        else canalDoContato.delete(`${orgId}:${contactId}`);
        if (v.pessoaNoComando) pessoaNoComando.add(`${orgId}:${contactId}`);
        else pessoaNoComando.delete(`${orgId}:${contactId}`);
      }
      return silentIds;
    },

    async loadEncerramentosDoFluxo(orgId, pointerId, contactIds) {
      const encerradaEm = new Map<string, number>();
      for (let i = 0; i < contactIds.length; i += LOTE_DE_CONTATOS) {
        const { data, error } = await admin
          .from("followup_enrollments")
          .select("contact_id, completed_at, updated_at")
          .eq("organization_id", orgId)
          .eq("pointer_id", pointerId)
          .in("status", [...STATUS_ENCERRADOS])
          .in("contact_id", contactIds.slice(i, i + LOTE_DE_CONTATOS));
        if (error) throw new Error(error.message);
        for (const row of (data ?? []) as Array<{ contact_id: string; completed_at: string | null; updated_at: string | null }>) {
          // Nem todo caminho de encerramento grava `completed_at`; o mais tardio dos dois é o fim.
          const fim = Math.max(Date.parse(row.completed_at ?? "") || 0, Date.parse(row.updated_at ?? "") || 0);
          if (fim > (encerradaEm.get(row.contact_id) ?? 0)) encerradaEm.set(row.contact_id, fim);
        }
      }
      const fatos = new Map<string, FatosDaReentrada>();
      for (const [contactId, fim] of encerradaEm) {
        fatos.set(contactId, { encerradaEm: fim, ultimaMensagemEm: ultimaMensagem.get(`${orgId}:${contactId}`) ?? null });
      }
      return fatos;
    },

    async loadContatosComPessoaNoComando(orgId, contactIds) {
      return new Set(contactIds.filter((id) => pessoaNoComando.has(`${orgId}:${id}`)));
    },

    async loadCanalDoSilencioso(orgId, contactIds) {
      const porContato = new Map<string, string>();
      for (const id of contactIds) {
        const canal = canalDoContato.get(`${orgId}:${id}`);
        if (canal) porContato.set(id, canal);
      }
      return porContato;
    },

    async loadContatosSemRespostaDaEquipe(orgId, contactIds) {
      return new Set(contactIds.filter((id) => semRespostaDaEquipe.has(`${orgId}:${id}`)));
    },

    async loadContatosQueSoResponderamAAutomacao(orgId, contactIds) {
      // Os dois fatos que a consulta precisa já estão aqui, colhidos na MESMA
      // leitura que decidiu o silêncio (`loadSilentContactIds`):
      const candidatos: CandidatoDoSilencio[] = [];
      for (const contactId of contactIds) {
        const boundary = origins.get(`${orgId}:${contactId}`);
        const inboundAt = ultimaMensagem.get(`${orgId}:${contactId}`);
        if (!boundary || inboundAt === undefined) continue;
        candidatos.push({
          contactId,
          conversationId: boundary.conversation_id,
          inboundAt: new Date(inboundAt).toISOString(),
        });
      }
      return contatosQueSoResponderamAAutomacao(admin, orgId, candidatos);
    },

    async loadContagemDeInscricoes(orgId, pointerId, contactIds) {
      // Conta TODAS as inscrições, de qualquer status: o teto é "quantas vezes
      // este fluxo já falou com esta pessoa", e uma tentativa cancelada no meio …
      const contagem = new Map<string, number>();
      for (let i = 0; i < contactIds.length; i += LOTE_DE_CONTATOS) {
        for (let de = 0; ; de += PAGINA_DE_INSCRICOES) {
          const { data, error } = await admin
            .from("followup_enrollments")
            .select("contact_id")
            .eq("organization_id", orgId)
            .eq("pointer_id", pointerId)
            .in("contact_id", contactIds.slice(i, i + LOTE_DE_CONTATOS))
            .order("id")
            .range(de, de + PAGINA_DE_INSCRICOES - 1);
          if (error) throw new Error(error.message);
          const linhas = (data ?? []) as Array<{ contact_id: string }>;
          for (const row of linhas) {
            contagem.set(row.contact_id, (contagem.get(row.contact_id) ?? 0) + 1);
          }
          if (linhas.length < PAGINA_DE_INSCRICOES) break;
        }
      }
      return contagem;
    },

    // A leitura é a do módulo compartilhado: a mesma pergunta que a condição da
    // regra faz e que o índice único cobra no INSERT.
    loadContatosComInscricaoViva(orgId, contactIds) {
      return lerContatosComInscricaoViva(admin, orgId, contactIds);
    },

    loadContatosComRetornoVivo(orgId, folgaMs) {
      return contatosQueORetornoSegura(admin, orgId, folgaMs);
    },

    async loadTriggerNode(orgId, versionId) {
      const { data, error } = await admin
        .from("followup_flow_versions")
        .select("graph")
        .eq("organization_id", orgId)
        .eq("id", versionId)
        .maybeSingle();
      if (error) throw new Error(error.message);
      if (!data) return null;
      return noDeGatilhoDoGrafo(flowGraphSchema.parse(data.graph));
    },

    async loadContactIdsEmCooldown(orgId, pointerId, contactIds, cutoffIso) {
      if (contactIds.length === 0) return new Set();
      const { data, error } = await admin
        .from("followup_enrollments")
        .select("contact_id")
        .eq("organization_id", orgId)
        .eq("pointer_id", pointerId)
        .in("contact_id", contactIds)
        .not("status", "in", `(${STATUS_VIVOS.join(",")})`)
        .gte("updated_at", cutoffIso);
      if (error) throw new Error(error.message);
      return new Set((data ?? []).map((row: { contact_id: string }) => row.contact_id));
    },

    async insertEnrollment(input) {
      // 23505 aqui agora é o índice ORG-WIDE (organization_id, contact_id) —
      // um contato já vivo em QUALQUER fluxo da org barra este insert (Task …
      const boundary = origins.get(`${input.organization_id}:${input.contact_id}`);
      if (!boundary) return { inserted: false };
      try { await assertServiceBoundarySupabase(admin, boundary); } catch (error) {
        if (error instanceof StaleServiceBoundaryError) return { inserted: false }; throw error;
      }
      const protection=(await protecaoAgendaSupabase(admin,input.organization_id,[input.contact_id])).get(input.contact_id);
      if(protection?.motivo==="leitura_indisponivel") throw new Error("agenda_read_failed");
      if(protection?.adiar) return {inserted:false};
      const { error } = await admin.from("followup_enrollments").insert({ ...input, conversation_id: boundary.conversation_id, service_boundary: boundary });
      if (error) {
        if (error.code === "23505") return { inserted: false };
        throw new Error(error.message);
      }
      return { inserted: true };
    },
  };
}

/**
 * A leitura de conversas da varredura de silêncio — a MESMA consulta de sempre
 * (filtros, janela e embeds intactos), agora servida uma vez por organização …
 */
async function consultarConversasDoSilencio(
  admin: SupabaseClient,
  orgId: string,
): Promise<LinhaDaConversa[]> {
  const { data, error } = await admin
    .from("conversations")
    .select(
      "id, service_revision, current_demanda_id, demandas!conversations_current_demanda_id_fkey(revision,fechada_em), status, assignee_kind, bot_silenced_until, last_outbound_at, messages!messages_conversation_id_fkey(organization_id,contact_id,conversation_id,service_revision,demanda_id,demanda_revision,sent_at), contact_id, last_inbound_at, channel_session_id, contacts:contact_id(tags, is_blocked, ai_authorized_at, phone_number, force_human, ai_opt_out), sessao:channel_session_id(metadata), organizations:organization_id(status, settings)",
    )
    .eq("organization_id", orgId).eq("demandas.organization_id", orgId)
    .eq("contacts.organization_id", orgId).eq("sessao.organization_id", orgId)
    .eq("messages.organization_id", orgId).eq("messages.direction", "inbound")
    .not("messages.service_revision", "is", null)
    .order("sent_at", { referencedTable: "messages", ascending: false })
    .limit(1, { referencedTable: "messages" })
    .not("last_inbound_at", "is", null)
    .not("status", "in", `(${CONVERSATION_TERMINAL_STATUSES.join(",")})`);
  if (error) throw new Error(error.message);
  return (data ?? []) as unknown as LinhaDaConversa[];
}
