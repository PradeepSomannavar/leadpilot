
import type { SupabaseClient } from "@supabase/supabase-js";
import { z } from "zod";

import { audit as auditReal } from "@/lib/audit";
import type { AuditAction } from "@/lib/audit/actions";
import { capabilitiesOf, getAdapter } from "@/lib/channels";
import { resolveSessionRef, CHANNEL_SESSION_REF_COLUMNS, type ChannelSessionRef } from "@/lib/channels/session-ref";
import type { ChannelGroup, ChannelProvider } from "@/lib/channels/types";
import { logger } from "@/lib/logger";

export class GrupoError extends Error {
  constructor(
    public readonly code: "sessao_nao_encontrada" | "canal_sem_grupos" | "filtro_nao_confirmado" | "grupo_desligado",
  ) {
    super(code);
    this.name = "GrupoError";
  }
}



const chatIdOfGroup = z.string().regex(/^[\d-]+@g\.us$/);

export interface GrupoDoNumero {
  chatId: string;
  subject: string | null;
  enabled: boolean;
  enabledAt: string | null;

  presente: boolean;

  iaResponde: boolean;
}

interface GroupRow {
  group_chat_id: string;
  subject: string | null;
  enabled: boolean;
  enabled_at: string | null;

  ia_responde: boolean | null;
}


type WriteRow = Omit<GroupRow, "ia_responde"> & { enabled_by_user_id: string | null };

export interface GruposDb {
  lerSessao(
    org: string,
    sessionId: string,
  ): Promise<{ provider: ChannelProvider; sessionRef: string; groupsCapability: "full" | "limited" | "none" } | null>;
  listarLinhas(org: string, sessionId: string): Promise<GroupRow[]>;
  contarLigados(org: string, sessionId: string): Promise<number>;
  gravarLinha(org: string, sessionId: string, row: WriteRow): Promise<{ id: string }>;

  definirIa(org: string, sessionId: string, groupChatId: string, value: boolean): Promise<{ id: string } | null>;
}

export interface DepsDeGrupos {
  db: GruposDb;
  listGroups(provider: ChannelProvider, sessionRef: string): Promise<ChannelGroup[]>;

  setGroupIntake(provider: ChannelProvider, sessionRef: string, receive: boolean): Promise<boolean>;
  audit(entry: {
    action: string;
    organizationId: string;
    actorUserId: string;
    resourceId: string;
    requestId: string;
    metadata: Record<string, unknown>;
  }): Promise<void>;
  agora(): Date;
}

async function sessionWithGroups(deps: DepsDeGrupos, org: string, sessionId: string) {
  const s = await deps.db.lerSessao(org, sessionId);
  if (!s) throw new GrupoError("sessao_nao_encontrada");
  if (s.groupsCapability === "none") throw new GrupoError("canal_sem_grupos");
  return s;
}

export async function listarGruposDoNumero(
  deps: DepsDeGrupos,
  e: { organizationId: string; channelSessionId: string },
): Promise<GrupoDoNumero[]> {
  const s = await sessionWithGroups(deps, e.organizationId, e.channelSessionId);
  const [ofChannel, recorded] = await Promise.all([
    deps.listGroups(s.provider, s.sessionRef),
    deps.db.listarLinhas(e.organizationId, e.channelSessionId),
  ]);
  const byId = new Map(recorded.map((l) => [l.group_chat_id, l]));
  const fromList = ofChannel.map((g) => {
    const l = byId.get(g.chatId);
    byId.delete(g.chatId);
    return {
      chatId: g.chatId,
      subject: g.subject ?? l?.subject ?? null,
      enabled: l?.enabled ?? false,
      enabledAt: l?.enabled_at ?? null,
      presente: true,
      // #2729: `l?.ia_responde ?? false` — grupo sem linha não tem como ter
      // a chave ligada, e `false` é o default da coluna (0653).
      iaResponde: l?.ia_responde === true,
    };
  });


  const orphans = [...byId.values()]
    .filter((l) => l.enabled)
    .map((l) => ({
      chatId: l.group_chat_id,
      subject: l.subject,
      enabled: l.enabled,
      enabledAt: l.enabled_at,
      presente: false,


      iaResponde: l.ia_responde === true,
    }));
  return [...fromList, ...orphans];
}


export async function alternarGrupo(
  deps: DepsDeGrupos,
  e: {
    organizationId: string;
    channelSessionId: string;
    groupChatId: string;
    subject: string | null;
    ligar: boolean;
    actorUserId: string;
    requestId: string;
  },
): Promise<{ enabled: boolean }> {
  chatIdOfGroup.parse(e.groupChatId);
  const s = await sessionWithGroups(deps, e.organizationId, e.channelSessionId);

  if (e.ligar) return enableGroup(deps, s, e);
  return disableGroup(deps, s, e);
}

type SessionWithGroups = Awaited<ReturnType<typeof sessionWithGroups>>;
interface ToggleInput {
  organizationId: string;
  channelSessionId: string;
  groupChatId: string;
  subject: string | null;
  actorUserId: string;
  requestId: string;
}


async function enableGroup(deps: DepsDeGrupos, s: SessionWithGroups, e: ToggleInput): Promise<{ enabled: boolean }> {


  let confirmou: boolean;
  try {
    confirmou = await deps.setGroupIntake(s.provider, s.sessionRef, true);
  } catch {
    confirmou = false;
  }
  if (!confirmou) throw new GrupoError("filtro_nao_confirmado");
  const agora = deps.agora().toISOString();
  const row = await deps.db.gravarLinha(e.organizationId, e.channelSessionId, {
    group_chat_id: e.groupChatId,
    subject: e.subject,
    enabled: true,
    enabled_at: agora,
    enabled_by_user_id: e.actorUserId,
  });
  await deps.audit({
    action: "channel.group_enabled",
    organizationId: e.organizationId,
    actorUserId: e.actorUserId,
    resourceId: row.id,
    requestId: e.requestId,
    metadata: { channel_session_id: e.channelSessionId, group_chat_id: e.groupChatId, filtro_confirmado: true },
  });
  return { enabled: true };
}


async function disableGroup(deps: DepsDeGrupos, s: SessionWithGroups, e: ToggleInput): Promise<{ enabled: boolean }> {
  const row = await deps.db.gravarLinha(e.organizationId, e.channelSessionId, {
    group_chat_id: e.groupChatId,
    subject: e.subject,
    enabled: false,
    enabled_at: null,
    enabled_by_user_id: null,
  });
  const remaining = await deps.db.contarLigados(e.organizationId, e.channelSessionId);
  const needsDisableFilter = remaining === 0;
  let filterDisabled: boolean | null = null;
  let reasonFailureOfFilter: string | null = null;
  if (needsDisableFilter) {
    try {
      filterDisabled = await deps.setGroupIntake(s.provider, s.sessionRef, false);
      if (!filterDisabled) reasonFailureOfFilter = "recusado_pelo_whatsapp";
    } catch (err) {
      filterDisabled = false;
      reasonFailureOfFilter = err instanceof Error ? err.message : String(err);
    }
    if (!filterDisabled) {
      logger.warn("grupos: não deu para desligar o filtro de recebimento depois de desligar o último grupo", {
        organizationId: e.organizationId,
        channelSessionId: e.channelSessionId,
        groupChatId: e.groupChatId,
        causa: reasonFailureOfFilter,
      });
    }
  }
  await deps.audit({
    action: "channel.group_disabled",
    organizationId: e.organizationId,
    actorUserId: e.actorUserId,
    resourceId: row.id,
    requestId: e.requestId,
    metadata: {
      channel_session_id: e.channelSessionId,
      group_chat_id: e.groupChatId,
      filtro_trocado: needsDisableFilter,
      filtro_desligado: filterDisabled,
      motivo_falha_do_filtro: reasonFailureOfFilter,
    },
  });
  return { enabled: false };
}


export async function definirIaDoGrupo(
  deps: DepsDeGrupos,
  e: {
    organizationId: string;
    channelSessionId: string;
    groupChatId: string;
    iaResponde: boolean;
    actorUserId: string;
    requestId: string;
  },
): Promise<{ ia_responde: boolean }> {
  chatIdOfGroup.parse(e.groupChatId);
  await sessionWithGroups(deps, e.organizationId, e.channelSessionId);

  const row = await deps.db.definirIa(e.organizationId, e.channelSessionId, e.groupChatId, e.iaResponde);
  if (!row) throw new GrupoError("grupo_desligado");
  await deps.audit({
    action: e.iaResponde ? "channel.group_ai_enabled" : "channel.group_ai_disabled",
    organizationId: e.organizationId,
    actorUserId: e.actorUserId,
    resourceId: row.id,
    requestId: e.requestId,
    metadata: {
      channel_session_id: e.channelSessionId,
      group_chat_id: e.groupChatId,
      ia_responde: e.iaResponde,
    },
  });
  return { ia_responde: e.iaResponde };
}

/** Dependências reais. `admin` é service role: TODA consulta filtra `organization_id`. */
export function criarDepsDeGrupos(admin: SupabaseClient): DepsDeGrupos {
  return {
    db: {
      async lerSessao(org, sessionId) {
        const { data } = await admin
          .from("channel_sessions")
          .select(`id, ${CHANNEL_SESSION_REF_COLUMNS}`)
          .eq("organization_id", org)
          .eq("id", sessionId)
          .maybeSingle();
        if (!data) return null;
        const ref = data as unknown as ChannelSessionRef & { provider: ChannelProvider };
        return { provider: ref.provider, sessionRef: resolveSessionRef(ref), groupsCapability: capabilitiesOf(ref.provider).groups };
      },
      async listarLinhas(org, sessionId) {
        const { data } = await admin
          .from("channel_session_groups")
          .select("group_chat_id, subject, enabled, enabled_at, ia_responde")
          .eq("organization_id", org)
          .eq("channel_session_id", sessionId);
        return (data ?? []) as GroupRow[];
      },
      async contarLigados(org, sessionId) {
        const { count } = await admin
          .from("channel_session_groups")
          .select("id", { count: "exact", head: true })
          .eq("organization_id", org)
          .eq("channel_session_id", sessionId)
          .eq("enabled", true);
        return count ?? 0;
      },
      async gravarLinha(org, sessionId, row) {
        const { data, error } = await admin
          .from("channel_session_groups")
          .upsert({ organization_id: org, channel_session_id: sessionId, ...row }, { onConflict: "organization_id,channel_session_id,group_chat_id" })
          .select("id")
          .single();
        if (error) throw error;
        return data as { id: string };
      },
      async definirIa(org, sessionId, groupChatId, valueLocal) {


        const { data, error } = await admin
          .from("channel_session_groups")
          .update({ ia_responde: valueLocal })
          .eq("organization_id", org)
          .eq("channel_session_id", sessionId)
          .eq("group_chat_id", groupChatId)
          .eq("enabled", true)
          .select("id")
          .maybeSingle();
        if (error) throw error;
        return data as { id: string } | null;
      },
    },
    async listGroups(provider, sessionRef) {
      const adapter = getAdapter(provider);
      if (!adapter.listGroups) throw new GrupoError("canal_sem_grupos");
      return adapter.listGroups({ sessionRef });
    },
    async setGroupIntake(provider, sessionRef, receive) {
      const adapter = getAdapter(provider);
      return adapter.setGroupIntake ? adapter.setGroupIntake({ sessionRef, receive }) : false;
    },
    async audit(entry) {
      await auditReal({
        action: entry.action as AuditAction,
        organizationId: entry.organizationId,
        actorUserId: entry.actorUserId,
        resourceType: "channel_session_group",
        resourceId: entry.resourceId,
        requestId: entry.requestId,
        metadata: entry.metadata,
      });
    },
    agora: () => new Date(),
  };
}
