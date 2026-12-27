
import type { SupabaseClient } from "@supabase/supabase-js";

import { channelKnobs } from "@/lib/automation/channel-window";
import { listSelectableChannels } from "@/lib/channels/selectable";
import { readPacingState } from "@/lib/agent-engine/pacing/ledger-supabase";
import { warmupCapFor } from "@/lib/agent-engine/pacing/engine";
import { logger } from "@/lib/logger";

import { agentNames } from "@/lib/users/attendant-name";

import { mask } from "./notice-on-support";
import { noticeDestinationMode } from "./notice-destination";
import { connectionNoticeTemplates } from "./notice-template";
import {
  screenNotices,
  canEnableNotice,
  type PublishedAgents,
  type ScreenNotice,
  type NoticeConnection,
  type ScreenConfig,
  type NoticeScreenFacts,
  type ScreenNoticeMember,
  type ScreenDestinationMode,
} from "./notice-state";
import { measureNoticeLoop, type LoopCase, type NoticeLoop } from "./notice-loop";
import { usablePublicUrl } from "./public-url";


export interface ScreenDelivery {
  id: string;
  case_id: string;

  update_event_id: string | null;

  destino_mascarado: string;
  status: string;
  erro_codigo: string | null;
  tentativas: number;
  enviado_em: string | null;
  created_at: string;
}

export interface ResponseConfig {
  channel_session_id: string | null;
  telefone: string;
  rotulo: string | null;
  ligado: boolean;
  resposta_whatsapp_habilitada: boolean;

  modelo_id: string | null;
  atualizado_em: string;

  destino_modo: ScreenDestinationMode;
}

export interface NoticeScreenStatus {
  config: ResponseConfig | null;

  equipe: ScreenNoticeMember[];

  equipe_indisponivel: boolean;
  conexoes: NoticeConnection[];
  avisos: ScreenNotice[];
  pode_ligar: boolean;
  entregas: ScreenDelivery[];
  laco: NoticeLoop;
}


const DELIVERIES_IN_LIST = 20;

const DAYS_OF_LOOP = 30;

const CASES_OF_LOOP = 100;

interface ConfigRow {
  channel_session_id: string | null;

  destino_modo: string | null;
  telefone_destino: string;
  rotulo: string | null;
  ligado: boolean;
  resposta_whatsapp_habilitada: boolean;
  modelo_id?: string | null;
  mensagens_ignoradas: number;
  ultima_mensagem_ignorada_em: string | null;
  updated_at: string;
}

export async function readNoticeScreenStatus(input: {
  db: SupabaseClient;
  admin: SupabaseClient;
  organizationId: string;

  urlPublica: string;
  agora?: Date;
}): Promise<NoticeScreenStatus> {
  const { db, admin, organizationId: orgId } = input;
  const now = input.agora ?? new Date();

  const [config, connections, agents, customerServiceExternal, deliveries] = await Promise.all([
    readConfig(db, orgId),
    readConnections(db, orgId),
    countAgentsPublished(db, orgId),
    isCustomerServiceExternal(db, orgId),
    readDeliveries(db, orgId),
  ]);

  const channelSelected = config?.channel_session_id ?? null;
  const [warmup, loop, team] = await Promise.all([
    channelSelected ? readWarmup(admin, orgId, channelSelected, now) : Promise.resolve(null),
    readLoop(admin, orgId, now),


    readTeam(admin, orgId),
  ]);

  const configInScreen: ScreenConfig | null = config
    ? {
        channelSessionId: config.channel_session_id,
        telefone: config.telefone_destino,
        rotulo: config.rotulo,
        ligado: config.ligado,
        respostaWhatsappHabilitada: config.resposta_whatsapp_habilitada,
        destinoModo: noticeDestinationMode({ destino_modo: config.destino_modo }),
        modeloId: config.modelo_id ?? null,
      }
    : null;

  const facts: NoticeScreenFacts = {
    conexoes: connections,
    config: configInScreen,
    urlPublicaOk: usablePublicUrl(input.urlPublica),
    agentesPublicados: agents,
    atendimentoExterno: customerServiceExternal,
    descarte: {
      ignoradas: config?.mensagens_ignoradas ?? 0,
      ultimaEm: config?.ultima_mensagem_ignorada_em ?? null,
    },
    aquecimento: warmup,
    agora: now,
  };

  return {
    config: config
      ? {
          channel_session_id: config.channel_session_id,


          telefone: config.telefone_destino,
          rotulo: config.rotulo,
          ligado: config.ligado,
          resposta_whatsapp_habilitada: config.resposta_whatsapp_habilitada,
          modelo_id: config.modelo_id ?? null,
          atualizado_em: config.updated_at,
          destino_modo: noticeDestinationMode({ destino_modo: config.destino_modo }),
        }
      : null,
    equipe: team ?? [],
    equipe_indisponivel: team === null,
    conexoes: connections,
    avisos: screenNotices(facts),
    pode_ligar: canEnableNotice(facts),
    entregas: deliveries,
    laco: loop,
  };
}


async function readTeam(
  admin: SupabaseClient,
  orgId: string,
): Promise<ScreenNoticeMember[] | null> {
  const { data, error } = await admin
    .from("user_organizations")
    .select("user_id, whatsapp_e164")
    .eq("organization_id", orgId)
    .is("revoked_at", null)
    .order("created_at", { ascending: true })
    .limit(200);
  if (error) {
    logger.warn("[aviso-de-caso] equipe não lida", { organizationId: orgId, causa: error.message });
    return null;
  }
  const rows = (data ?? []) as Array<{ user_id: string; whatsapp_e164: string | null }>;
  if (rows.length === 0) return [];
  const names = await agentNames(orgId, rows.map((l) => l.user_id));
  return rows.map((l) => ({
    user_id: l.user_id,
    nome: names.get(l.user_id) ?? null,

    whatsapp: l.whatsapp_e164,
  }));
}

async function readConfig(db: SupabaseClient, orgId: string): Promise<ConfigRow | null> {
  const { data, error } = await db
    .from("case_notice_settings")
    .select(
      "channel_session_id, destino_modo:destination_mode, telefone_destino:destination_phone, rotulo:label, ligado:enabled, resposta_whatsapp_habilitada:whatsapp_reply_enabled, modelo_id:template_id, mensagens_ignoradas:ignored_messages, ultima_mensagem_ignorada_em:last_ignored_message_at, updated_at",
    )
    .eq("organization_id", orgId)
    .maybeSingle();
  if (error) {


    logger.warn("[aviso-de-caso] configuração não lida", {
      organizationId: orgId,
      causa: error.message,
    });
    return null;
  }
  return (data as ConfigRow | null) ?? null;
}


async function readConnections(db: SupabaseClient, orgId: string): Promise<NoticeConnection[]> {
  const channels = await listSelectableChannels(db, orgId);

  const inUsage = new Set<string>();
  const [versions, routers] = await Promise.all([
    db
      .from("ai_agent_versions")
      .select("channel_session_id")
      .eq("organization_id", orgId)
      .eq("status", "published")
      .not("channel_session_id", "is", null),
    db
      .from("ai_routers")
      .select("channel_session_id")
      .eq("organization_id", orgId)
      .eq("is_active", true),
  ]);
  for (const source of [versions, routers]) {
    if (source.error) {


      logger.warn("[aviso-de-caso] uso do canal não medido", {
        organizationId: orgId,
        causa: source.error.message,
      });
      continue;
    }
    for (const row of (source.data ?? []) as Array<{ channel_session_id: string | null }>) {
      if (row.channel_session_id) inUsage.add(row.channel_session_id);
    }
  }



  const models = new Map(
    await Promise.all(
      channels
        .filter((c) => !c.aceitaMensagemLivre)
        .map(async (c) => [c.id, await connectionNoticeTemplates(db, orgId, c.id)] as const),
    ),
  );

  return channels.map((c) => ({
    id: c.id,
    nome: c.display_name,
    status: c.status,
    aceitaMensagemLivre: c.aceitaMensagemLivre,
    atendeClientes: inUsage.has(c.id),
    ...(c.aceitaMensagemLivre ? {} : { modelos: models.get(c.id) ?? [] }),
  }));
}


async function countAgentsPublished(
  db: SupabaseClient,
  orgId: string,
): Promise<PublishedAgents | null> {
  const { data, error } = await db
    .from("ai_agents")
    .select("id, operation_mode, paused_at, archived_at, published_version_id")
    .eq("organization_id", orgId)
    .is("archived_at", null)
    .is("paused_at", null)
    .not("published_version_id", "is", null);
  if (error) {
    logger.warn("[aviso-de-caso] agentes não contados", {
      organizationId: orgId,
      causa: error.message,
    });
    return null;
  }
  const rowsLocal = (data ?? []) as Array<{
    id: string;
    operation_mode: string | null;
    published_version_id: string | null;
  }>;
  if (rowsLocal.length === 0) return { total: 0, comCasos: 0, assistidos: 0 };

  const versionsLocal = await db
    .from("ai_agent_versions")
    .select("id, cases_enabled")
    .eq("organization_id", orgId)
    .in(
      "id",
      rowsLocal.map((l) => l.published_version_id).filter((v): v is string => Boolean(v)),
    );
  if (versionsLocal.error) {
    logger.warn("[aviso-de-caso] versões publicadas não lidas", {
      organizationId: orgId,
      causa: versionsLocal.error.message,
    });
    return null;
  }
  const withCases = new Set(
    ((versionsLocal.data ?? []) as Array<{ id: string; cases_enabled: boolean }>)
      .filter((v) => v.cases_enabled)
      .map((v) => v.id),
  );

  return {
    total: rowsLocal.length,
    comCasos: rowsLocal.filter((l) => l.published_version_id && withCases.has(l.published_version_id))
      .length,
    assistidos: rowsLocal.filter((l) => l.operation_mode === "assisted").length,
  };
}

async function isCustomerServiceExternal(db: SupabaseClient, orgId: string): Promise<boolean> {
  const { data, error } = await db
    .from("organizations")
    .select("settings")
    .eq("id", orgId)
    .maybeSingle();


  if (error || !data) return false;
  const settings = (data as { settings?: Record<string, unknown> | null }).settings ?? {};
  return settings.ai_dispatch_mode === "external";
}

async function readDeliveries(db: SupabaseClient, orgId: string): Promise<ScreenDelivery[]> {
  const { data, error } = await db
    .from("case_notice_deliveries")
    .select("id, case_id, update_event_id, destino:destination, status, erro_codigo:error_code, tentativas:attempts, enviado_em:sent_at, created_at")
    .eq("organization_id", orgId)
    .order("created_at", { ascending: false })
    .limit(DELIVERIES_IN_LIST);
  if (error) {
    logger.warn("[aviso-de-caso] histórico de entregas não lido", {
      organizationId: orgId,
      causa: error.message,
    });
    return [];
  }
  return (
    (data ?? []) as Array<Omit<ScreenDelivery, "destino_mascarado"> & { destino: string }>
  ).map(({ destino: destination, ...rest }) => ({ ...rest, destino_mascarado: mask(destination) }));
}


async function readWarmup(
  admin: SupabaseClient,
  orgId: string,
  channelSessionId: string,
  nowLocal: Date,
): Promise<NoticeScreenFacts["aquecimento"]> {
  try {
    const knobs = await channelKnobs(admin, orgId, channelSessionId);
    const state = await readPacingState(admin, orgId, channelSessionId, {
      agora: nowLocal,
      timezone: knobs.timezone,
    });
    const ageDays = state.numberActivatedAt
      ? Math.max(0, (nowLocal.getTime() - state.numberActivatedAt.getTime()) / 86_400_000)
      : 0;
    const capLocal = warmupCapFor(ageDays, knobs.warmupDailyCaps);



    const withoutCap = [...knobs.warmupDailyCaps]
      .sort((a, b) => a.minAgeDays - b.minAgeDays)
      .find((step) => step.cap === null);
    const endIn =
      state.numberActivatedAt && withoutCap
        ? new Date(
            state.numberActivatedAt.getTime() + withoutCap.minAgeDays * 86_400_000,
          ).toISOString()
        : null;

    return { enviadosHoje: state.sentToday, teto: capLocal, fimEm: endIn };
  } catch (err) {
    logger.warn("[aviso-de-caso] aquecimento do número não medido", {
      organizationId: orgId,
      channelSessionId,
      causa: err instanceof Error ? err.message : String(err),
    });
    return null;
  }
}


async function readLoop(admin: SupabaseClient, orgId: string, nowLocal2: Date): Promise<NoticeLoop> {
  const empty = measureNoticeLoop([]);
  const since = new Date(nowLocal2.getTime() - DAYS_OF_LOOP * 86_400_000).toISOString();

  // ⚠️ `organization_id` filtrado À MÃO nas três: o client BYPASSA a RLS, e a
  // organização vem da sessão resolvida pela rota.
  const cases = await admin
    .from("agent_cases")
    .select("id, opened_at")
    .eq("organization_id", orgId)
    .gte("opened_at", since)
    .order("opened_at", { ascending: false })
    .limit(CASES_OF_LOOP);
  if (cases.error) {
    logger.warn("[aviso-de-caso] laço de retorno não medido", {
      organizationId: orgId,
      causa: cases.error.message,
    });
    return empty;
  }
  const rowsLocal2 = (cases.data ?? []) as Array<{ id: string; opened_at: string }>;
  if (rowsLocal2.length === 0) return empty;
  const ids = rowsLocal2.map((c) => c.id);

  const [deliveriesLocal, events] = await Promise.all([
    admin
      .from("case_notice_deliveries")
      .select("case_id, enviado_em:sent_at")
      .eq("organization_id", orgId)
      .eq("status", "sent")
      .is("update_event_id", null)
      .in("case_id", ids),
    admin
      .from("agent_case_events")
      .select("case_id, created_at")
      .eq("organization_id", orgId)
      .eq("actor_kind", "user")
      .in("case_id", ids)
      .order("created_at", { ascending: true }),
  ]);
  if (deliveriesLocal.error || events.error) {
    logger.warn("[aviso-de-caso] laço de retorno incompleto", {
      organizationId: orgId,
      causa: (deliveriesLocal.error ?? events.error)?.message,
    });
    return empty;
  }

  const leftIn = new Map<string, string>();
  for (const e of (deliveriesLocal.data ?? []) as Array<{ case_id: string; enviado_em: string | null }>) {
    if (e.enviado_em) leftIn.set(e.case_id, e.enviado_em);
  }


  const firstAction = new Map<string, string>();
  for (const e of (events.data ?? []) as Array<{ case_id: string; created_at: string }>) {
    if (!firstAction.has(e.case_id)) firstAction.set(e.case_id, e.created_at);
  }

  const sample: LoopCase[] = rowsLocal2.map((c) => ({
    caseId: c.id,
    abertoEm: c.opened_at,
    avisoSaiuEm: leftIn.get(c.id) ?? null,
    primeiraAcaoHumanaEm: firstAction.get(c.id) ?? null,
  }));
  return measureNoticeLoop(sample);
}
