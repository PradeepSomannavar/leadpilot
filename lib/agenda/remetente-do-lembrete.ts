import type { SupabaseClient } from "@supabase/supabase-js";

import { PROVIDERS_DE_TELEFONE, transportaMensagem } from "@/lib/channels/capabilities";
import { canalAceitaTextoLivreAgora } from "@/lib/channels/janela";

export interface CanalDoLembrete {
  id: string;
  provider: string | null;
  status: string;
  archived_at: string | null;
  metadata?: { disabled?: boolean } | null;
  lastInboundAt: string | null;
}

export type MotivoSemRemetente =
  | "falha_ao_ler_remetente"
  | "conversa_do_compromisso_invalida"
  | "canal_indicado_indisponivel"
  | "canal_fora_da_janela_24h"
  | "sem_canal"
  | "remetente_ambiguo";
export type RemetenteDoLembrete =
  | { canal: CanalDoLembrete; motivo: null }
  | {
      canal: null;
      motivo: MotivoSemRemetente;
      foraDaJanela?: CanalDoLembrete;
    };

export function decidirRemetenteDoLembrete(
  channels: CanalDoLembrete[],
  specifiedChannelId: string | null,
  now: Date,
  contactPhone?: string | null,
): RemetenteDoLembrete {
  const operational = (c: CanalDoLembrete) =>
    c.status === "WORKING" &&
    !c.archived_at &&
    c.metadata?.disabled !== true &&
    transportaMensagem(c.provider);
  if (specifiedChannelId) {
    const channel = channels.find((c) => c.id === specifiedChannelId);
    if (!channel || !operational(channel)) return { canal: null, motivo: "canal_indicado_indisponivel" };
    return canalAceitaTextoLivreAgora(channel.provider, channel.lastInboundAt, now)
      ? { canal: channel, motivo: null }
      : { canal: null, motivo: "canal_fora_da_janela_24h", foraDaJanela: channel };
  }

  const prefer = (list: CanalDoLembrete[]) => {
    if (contactPhone === undefined) return list;
    const hasPhone = Boolean(contactPhone?.trim());
    const preferred = list.filter(
      (c) => (PROVIDERS_DE_TELEFONE as readonly string[]).includes(c.provider ?? "") === hasPhone,
    );
    return preferred.length > 0 ? preferred : list;
  };
  const operationalLocal = channels.filter(operational);
  const candidates = prefer(
    operationalLocal.filter((c) => canalAceitaTextoLivreAgora(c.provider, c.lastInboundAt, now)),
  );
  if (candidates.length > 1) return { canal: null, motivo: "remetente_ambiguo" };
  const unique = candidates[0];
  if (candidates.length === 1 && unique) return { canal: unique, motivo: null };
  if (operationalLocal.length === 0) return { canal: null, motivo: "sem_canal" };
  const outsideOfWindow = prefer(operationalLocal);
  return outsideOfWindow.length === 1 && outsideOfWindow[0]
    ? { canal: null, motivo: "canal_fora_da_janela_24h", foraDaJanela: outsideOfWindow[0] }
    : { canal: null, motivo: "canal_fora_da_janela_24h" };
}

export async function resolverRemetenteDoLembrete(
  admin: SupabaseClient,
  compromisso: { organization_id: string; contact_id: string; conversation_id?: string | null },
  typeChannelId: string | null,
  now: Date,
  contactPhone?: string | null,
): Promise<RemetenteDoLembrete> {
  const org = compromisso.organization_id;
  let specified = typeChannelId;
  if (!specified && compromisso.conversation_id) {
    const { data, error } = await admin
      .from("conversations")
      .select("channel_session_id")
      .eq("id", compromisso.conversation_id)
      .eq("organization_id", org)
      .eq("contact_id", compromisso.contact_id)
      .maybeSingle();
    if (error) return { canal: null, motivo: "falha_ao_ler_remetente" };
    if (!data?.channel_session_id)
      return { canal: null, motivo: "conversa_do_compromisso_invalida" };
    specified = data.channel_session_id;
  }
  let query = admin
    .from("channel_sessions")
    .select("id, provider, status, archived_at, metadata", { count: "exact" })
    .eq("organization_id", org);
  if (specified) query = query.eq("id", specified);
  else query = query.eq("status", "WORKING").is("archived_at", null);
  const { data, error, count } = await query;
  if (error) return { canal: null, motivo: "falha_ao_ler_remetente" };
  if (!specified && count != null && count > (data?.length ?? 0)) {
    return { canal: null, motivo: "remetente_ambiguo" };
  }
  const channels: CanalDoLembrete[] = (data ?? []).map((c) => ({ ...c, lastInboundAt: null }));
  const restricted = channels.filter(
    (c) => transportaMensagem(c.provider) && !canalAceitaTextoLivreAgora(c.provider, null, now),
  );
  if (restricted.length) {
    const { data: conversations, error: errorLocal } = await admin
      .from("conversations")
      .select("channel_session_id, last_inbound_at")
      .eq("organization_id", org)
      .eq("contact_id", compromisso.contact_id)
      .in(
        "channel_session_id",
        restricted.map((c) => c.id),
      );
    if (errorLocal) return { canal: null, motivo: "falha_ao_ler_remetente" };
    for (const conversation of conversations ?? []) {
      const channel = channels.find((c) => c.id === conversation.channel_session_id);
      if (
        channel &&
        conversation.last_inbound_at &&
        (!channel.lastInboundAt || conversation.last_inbound_at > channel.lastInboundAt)
      ) {
        channel.lastInboundAt = conversation.last_inbound_at;
      }
    }
  }
  return decidirRemetenteDoLembrete(channels, specified, now, contactPhone);
}

