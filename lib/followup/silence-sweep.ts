import { calendarProtectionSupabase } from "@/lib/agenda/protecao-followup";
import { assertServiceBoundarySupabase } from "@/lib/atendimento/origem";
import { StaleServiceBoundaryError, parseServiceBoundary, assertCurrentServiceBoundary, type ServiceBoundary } from "@/lib/atendimento/fronteira";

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

import { LOTE_DE_CONTATOS, lerContatosComInscricaoViva, STATUS_VIVOS } from "./inscricao-viva";

export interface SilencePointer {
  id: string;
  organization_id: string;
  active_version_id: string;
  threshold_minutes: number;
  segments: string[];

  reentry_pause_minutes?: number;

  max_silence_minutes?: number;

  reentry_pause_basis?: BaseDaPausa;

  exige_resposta_da_equipe?: boolean;

  max_enrollments_por_contato?: number;

  handoff_policy?: "pause" | "cancel" | "allow";
}

/** DB surface o sweep precisa — narrow por consumidor (mesma doutrina de `AdminClient`/`ReactivityAdminClient`/`FollowupGateDb`). */
export interface SilenceSweepDb {

  loadActiveSilencePointers(): Promise<SilencePointer[]>;

  loadSilentContactIds(orgId: string, cutoffIso: string, segments: string[], sinceIso?: string): Promise<string[]>;

  iniciarVarreduraDaLeitura?(): void;
  encerrarVarreduraDaLeitura?(): void;

  loadCanalDoSilencioso?(orgId: string, contactIds: string[]): Promise<Map<string, string>>;

  loadContatosComRetornoVivo(orgId: string, slackMs: number): Promise<Set<string>>;

  loadEncerramentosDoFluxo(orgId: string, pointerId: string, contactIds: string[]): Promise<Map<string, FatosDaReentrada>>;

  loadContatosComPessoaNoComando(orgId: string, contactIds: string[]): Promise<Set<string>>;

  loadContatosSemRespostaDaEquipe?(orgId: string, contactIds: string[]): Promise<Set<string>>;

  loadContatosQueSoResponderamAAutomacao?(orgId: string, contactIds: string[]): Promise<Set<string>>;

  loadContagemDeInscricoes?(orgId: string, pointerId: string, contactIds: string[]): Promise<Map<string, number>>;

  loadTriggerNode(orgId: string, versionId: string): Promise<NoDeGatilho | null>;

  loadContactIdsEmCooldown(
    orgId: string,
    pointerId: string,
    contactIds: string[],
    cutoffIso: string,
  ): Promise<Set<string>>;

  loadContatosComInscricaoViva(orgId: string, contactIds: string[]): Promise<Set<string>>;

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

  skipped_cooldown: number;

  skipped_pending_return: number;

  skipped_reentry_pause: number;

  skipped_human_owned: number;

  skipped_sem_resposta_da_equipe: number;

  skipped_resposta_a_automacao: number;

  skipped_teto_de_repeticoes: number;

  skipped_sem_agente_no_canal: number;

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



  const agentCache = new Map<string, Promise<{ agentId: string | null; barrado: boolean }>>();
  const decideAgent = (
    orgId: string,
    pointerId: string,
    requestsAgent: boolean,
    channel?: string | null,
  ): Promise<{ agentId: string | null; barrado: boolean }> => {
    const key = `${orgId}:${pointerId}:${requestsAgent ? "1" : "0"}:${channel ?? "-"}`;
    let hit = agentCache.get(key);
    if (!hit) {
      hit = decidirAgenteDoEnrollmentAutomatico(gateDb, orgId, pointerId, requestsAgent, channel);
      agentCache.set(key, hit);
    }
    return hit;
  };



  db.iniciarVarreduraDaLeitura?.();

  for (const pointer of pointers) {
    try {
      const trigger = await db.loadTriggerNode(pointer.organization_id, pointer.active_version_id);
      if (!trigger) continue;

      const { agentId, barrado: blockedLocal } = await decideAgent(
        pointer.organization_id,
        pointer.id,
        trigger.pedeAgente,
      );
      if (blockedLocal) {
        summary.pointers_gated_out++;
        continue;
      }

      const cutoffIso = new Date(clock().getTime() - pointer.threshold_minutes * 60_000).toISOString();
      const sinceIsoLocal =
        pointer.max_silence_minutes && pointer.max_silence_minutes > pointer.threshold_minutes
          ? new Date(clock().getTime() - pointer.max_silence_minutes * 60_000).toISOString()
          : undefined;
      const contactIds = await db.loadSilentContactIds(pointer.organization_id, cutoffIso, pointer.segments, sinceIsoLocal);
      if (contactIds.length === 0) continue;



      const channelByContact =
        (await db.loadCanalDoSilencioso?.(pointer.organization_id, contactIds)) ??
        new Map<string, string>();

      const inCooldown = await db.loadContactIdsEmCooldown(
        pointer.organization_id,
        pointer.id,
        contactIds,
        cutoffIso,
      );
      const nextEvalAt = clock().toISOString();
      const withReturn = await db.loadContatosComRetornoVivo(
        pointer.organization_id,
        folgaDepoisDoRetorno(pointer.threshold_minutes),
      );
      const pauseMinutes = pointer.reentry_pause_minutes ?? 0;
      const closures =
        pauseMinutes > 0
          ? await db.loadEncerramentosDoFluxo(pointer.organization_id, pointer.id, contactIds)
          : new Map<string, FatosDaReentrada>();
      const withPerson =
        pointer.handoff_policy !== "allow"
          ? await db.loadContatosComPessoaNoComando(pointer.organization_id, contactIds)
          : new Set<string>();


      const withoutReplyFromTeam = pointer.exige_resposta_da_equipe
        ? (await db.loadContatosSemRespostaDaEquipe?.(pointer.organization_id, contactIds)) ??
          new Set<string>(contactIds)
        : new Set<string>();


      const onlyRepliedAAutomation =
        (await db.loadContatosQueSoResponderamAAutomacao?.(pointer.organization_id, contactIds)) ??
        new Set<string>();


      const cap = pointer.max_enrollments_por_contato ?? 0;
      const repetitions =
        cap > 0
          ? ((await db.loadContagemDeInscricoes?.(pointer.organization_id, pointer.id, contactIds)) ??
            new Map(contactIds.map((id) => [id, cap])))
          : new Map<string, number>();
      const withEnrollmentLive = await db.loadContatosComInscricaoViva(pointer.organization_id, contactIds);

      for (const contactId of contactIds) {
        if (withReturn.has(contactId)) {
          summary.skipped_pending_return++;
          continue;
        }
        if (withPerson.has(contactId)) {
          summary.skipped_human_owned++;
          continue;
        }


        if (withoutReplyFromTeam.has(contactId)) {
          summary.skipped_sem_resposta_da_equipe++;
          continue;
        }

        if (onlyRepliedAAutomation.has(contactId)) {
          summary.skipped_resposta_a_automacao++;
          continue;
        }
        if (cap > 0 && (repetitions.get(contactId) ?? 0) >= cap) {
          summary.skipped_teto_de_repeticoes++;
          continue;
        }
        if (inCooldown.has(contactId)) {
          summary.skipped_cooldown++;
          continue;
        }
        if (emPausaDeReentrada(closures.get(contactId), pauseMinutes, clock(), pointer.reentry_pause_basis)) {
          summary.skipped_reentry_pause++;
          continue;
        }


        if (withEnrollmentLive.has(contactId)) {
          summary.skipped_existing++;
          continue;
        }


        const channelLocal = channelByContact.get(contactId) ?? null;
        const decision =
          channelLocal === null
            ? { agentId, barrado: blockedLocal }
            : await decideAgent(pointer.organization_id, pointer.id, trigger.pedeAgente, channelLocal);
        if (decision.barrado) {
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
          agent_id: decision.agentId,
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

      ai_opt_out: boolean | null;
    }
  | null;


type ConversationRow = {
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


const STATUS_CLOSED = ["completed", "cancelled", "dead"] as const;


const ENROLLMENTS_PAGE = 1000;

/** Production adapter: `SilenceSweepDb` sobre o client service-role real. */
export function createSupabaseSilenceSweepDb(admin: SupabaseClient): SilenceSweepDb {
  const origins = new Map<string, ServiceBoundary>();


  const lastMessage = new Map<string, number>();
  const personInCommand = new Set<string>();
  const withoutReplyFromTeamLocal = new Set<string>();


  const channelOfContact = new Map<string, string>();

  let scanFromReadOpen = false;
  let conversationsByOrg = new Map<string, Promise<ConversationRow[]>>();
  const loadConversations = (orgId: string): Promise<ConversationRow[]> => {
    if (!scanFromReadOpen) return queryConversationsOfSilence(admin, orgId);
    const inCache = conversationsByOrg.get(orgId);
    if (inCache) return inCache;
    const read = queryConversationsOfSilence(admin, orgId);
    conversationsByOrg.set(orgId, read);
    void read.catch(() => {
      if (conversationsByOrg.get(orgId) === read) conversationsByOrg.delete(orgId);
    });
    return read;
  };
  return {
    iniciarVarreduraDaLeitura() {
      scanFromReadOpen = true;
      conversationsByOrg = new Map();
    },
    encerrarVarreduraDaLeitura() {
      scanFromReadOpen = false;
      conversationsByOrg = new Map();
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

    async loadSilentContactIds(orgId, cutoffIso, segments, sinceIsoLocal2) {


      const data = await loadConversations(orgId);
      const cutoff = new Date(cutoffIso).getTime();
      const since = sinceIsoLocal2 ? new Date(sinceIsoLocal2).getTime() : null;
      const now = new Date();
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
          const access = decidirElegibilidade(
            montarEstadoDeElegibilidade({
              orgStatus: row.organizations?.status ?? null,
              canalDesativado: metadata.disabled,
              aiGate: metadata.ai_gate,
              aiGateMode: metadata.ai_gate_mode,
              aiTestPhoneNumbers: metadata.ai_test_phone_numbers,
              contactPhoneNumber: row.contacts?.phone_number ?? null,
              forceHuman: false,

              aiOptOut: row.contacts?.ai_opt_out ?? false,
              assigneeKind: null,


              metadataDaConversa: null,
              botSilencedUntil: null,
              aiAuthorizedAt: row.contacts?.ai_authorized_at ?? null,
              contactTags: row.contacts?.tags ?? null,
              orgSettings: row.organizations?.settings,
              agora: now,
              ttlMs,
            }),
          );
          latest.set(row.contact_id, {
            boundary, at,
            tags: row.contacts?.tags ?? [],
            blocked: row.contacts?.is_blocked ?? false,
            permitidoPeloGate: access.permite,


            respondido:
              row.last_outbound_at != null && Date.parse(row.last_outbound_at) > at,
            pessoaNoComando:
              row.assignee_kind === "user" ||
              row.contacts?.force_human === true ||
              row.contacts?.ai_opt_out === true ||
              (row.bot_silenced_until != null && Date.parse(row.bot_silenced_until) > now.getTime()),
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


        if (!v.permitidoPeloGate) continue;
        if (v.at > cutoff) continue;
        if (since !== null && v.at < since) continue;
        if (segments.length > 0 && !segments.some((s) => v.tags.includes(s))) continue;
        silentIds.push(contactId);
        origins.set(`${orgId}:${contactId}`, v.boundary);
        lastMessage.set(`${orgId}:${contactId}`, v.at);
        if (v.respondido) withoutReplyFromTeamLocal.delete(`${orgId}:${contactId}`);
        else withoutReplyFromTeamLocal.add(`${orgId}:${contactId}`);
        if (v.canal) channelOfContact.set(`${orgId}:${contactId}`, v.canal);
        else channelOfContact.delete(`${orgId}:${contactId}`);
        if (v.pessoaNoComando) personInCommand.add(`${orgId}:${contactId}`);
        else personInCommand.delete(`${orgId}:${contactId}`);
      }
      return silentIds;
    },

    async loadEncerramentosDoFluxo(orgId, pointerId, contactIds) {
      const closedIn = new Map<string, number>();
      for (let i = 0; i < contactIds.length; i += LOTE_DE_CONTATOS) {
        const { data, error } = await admin
          .from("followup_enrollments")
          .select("contact_id, completed_at, updated_at")
          .eq("organization_id", orgId)
          .eq("pointer_id", pointerId)
          .in("status", [...STATUS_CLOSED])
          .in("contact_id", contactIds.slice(i, i + LOTE_DE_CONTATOS));
        if (error) throw new Error(error.message);
        for (const row of (data ?? []) as Array<{ contact_id: string; completed_at: string | null; updated_at: string | null }>) {

          const end = Math.max(Date.parse(row.completed_at ?? "") || 0, Date.parse(row.updated_at ?? "") || 0);
          if (end > (closedIn.get(row.contact_id) ?? 0)) closedIn.set(row.contact_id, end);
        }
      }
      const facts = new Map<string, FatosDaReentrada>();
      for (const [contactId, endLocal] of closedIn) {
        facts.set(contactId, { encerradaEm: endLocal, ultimaMensagemEm: lastMessage.get(`${orgId}:${contactId}`) ?? null });
      }
      return facts;
    },

    async loadContatosComPessoaNoComando(orgId, contactIds) {
      return new Set(contactIds.filter((id) => personInCommand.has(`${orgId}:${id}`)));
    },

    async loadCanalDoSilencioso(orgId, contactIds) {
      const byContact = new Map<string, string>();
      for (const id of contactIds) {
        const channelLocal2 = channelOfContact.get(`${orgId}:${id}`);
        if (channelLocal2) byContact.set(id, channelLocal2);
      }
      return byContact;
    },

    async loadContatosSemRespostaDaEquipe(orgId, contactIds) {
      return new Set(contactIds.filter((id) => withoutReplyFromTeamLocal.has(`${orgId}:${id}`)));
    },

    async loadContatosQueSoResponderamAAutomacao(orgId, contactIds) {


      const candidates: CandidatoDoSilencio[] = [];
      for (const contactId of contactIds) {
        const boundary = origins.get(`${orgId}:${contactId}`);
        const inboundAt = lastMessage.get(`${orgId}:${contactId}`);
        if (!boundary || inboundAt === undefined) continue;
        candidates.push({
          contactId,
          conversationId: boundary.conversation_id,
          inboundAt: new Date(inboundAt).toISOString(),
        });
      }
      return contatosQueSoResponderamAAutomacao(admin, orgId, candidates);
    },

    async loadContagemDeInscricoes(orgId, pointerId, contactIds) {


      const count = new Map<string, number>();
      for (let i = 0; i < contactIds.length; i += LOTE_DE_CONTATOS) {
        for (let of = 0; ; of += ENROLLMENTS_PAGE) {
          const { data, error } = await admin
            .from("followup_enrollments")
            .select("contact_id")
            .eq("organization_id", orgId)
            .eq("pointer_id", pointerId)
            .in("contact_id", contactIds.slice(i, i + LOTE_DE_CONTATOS))
            .order("id")
            .range(of, of + ENROLLMENTS_PAGE - 1);
          if (error) throw new Error(error.message);
          const rows = (data ?? []) as Array<{ contact_id: string }>;
          for (const row of rows) {
            count.set(row.contact_id, (count.get(row.contact_id) ?? 0) + 1);
          }
          if (rows.length < ENROLLMENTS_PAGE) break;
        }
      }
      return count;
    },



    loadContatosComInscricaoViva(orgId, contactIds) {
      return lerContatosComInscricaoViva(admin, orgId, contactIds);
    },

    loadContatosComRetornoVivo(orgId, slackMsLocal) {
      return contatosQueORetornoSegura(admin, orgId, slackMsLocal);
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


      const boundary = origins.get(`${input.organization_id}:${input.contact_id}`);
      if (!boundary) return { inserted: false };
      try { await assertServiceBoundarySupabase(admin, boundary); } catch (error) {
        if (error instanceof StaleServiceBoundaryError) return { inserted: false }; throw error;
      }
      const protection=(await calendarProtectionSupabase(admin,input.organization_id,[input.contact_id])).get(input.contact_id);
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


async function queryConversationsOfSilence(
  admin: SupabaseClient,
  orgId: string,
): Promise<ConversationRow[]> {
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
  return (data ?? []) as unknown as ConversationRow[];
}
