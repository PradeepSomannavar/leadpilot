
import type { SupabaseClient } from "@supabase/supabase-js";

import { audit } from "@/lib/audit";
import { queryTolerantToMissingArchived, type DbErrorLike } from "@/lib/channels/archived";

export type CodigoDaMudancaDeNumero =
  | "router_not_found"
  | "numero_atual_ainda_ativo"
  | "numero_novo_invalido"
  | "numero_novo_ja_tem_roteador"
  | "update_failed";

export type ResultadoDaMudancaDeNumero =
  | {
      ok: true;

      de: string;

      para: string;

      movido: boolean;
    }
  | { ok: false; code: CodigoDaMudancaDeNumero };

export interface QuemMoveu {
  userId?: string | null;
  apiTokenId?: string | null;
  requestId?: string | null;
}

interface ReadChannel {
  id: string;
  archived_at?: string | null;
}


function archivedChannel(
  read: { data: ReadChannel | null; error: DbErrorLike | null; schemaOutdated: boolean },
): { arquivado: boolean; erro: boolean } {
  if (read.error) return { arquivado: false, erro: true };
  if (!read.data) return { arquivado: true, erro: false };


  if (read.schemaOutdated) return { arquivado: false, erro: false };
  return { arquivado: (read.data.archived_at ?? null) !== null, erro: false };
}

export async function moverRoteadorParaNumero(
  db: SupabaseClient,
  params: {
    organizationId: string;
    routerId: string;
    novoChannelSessionId: string;
    quemMoveu?: QuemMoveu;
  },
): Promise<ResultadoDaMudancaDeNumero> {
  const { organizationId, routerId, novoChannelSessionId: newChannelSessionId } = params;

  const { data: router, error: routerError } = await db
    .from("ai_routers")
    .select("id, name, channel_session_id")
    .eq("id", routerId)
    .eq("organization_id", organizationId)
    .maybeSingle();
  if (routerError || !router) return { ok: false, code: "router_not_found" };

  const row = router as { id: string; name: string; channel_session_id: string };
  const fromValue = row.channel_session_id;
  if (fromValue === newChannelSessionId) {
    return { ok: true, de: fromValue, para: newChannelSessionId, movido: false };
  }

  const currentRead = await queryTolerantToMissingArchived(
    () =>
      db
        .from("channel_sessions")
        .select("id, archived_at")
        .eq("organization_id", organizationId)
        .eq("id", fromValue)
        .maybeSingle(),
    () =>
      db
        .from("channel_sessions")
        .select("id")
        .eq("organization_id", organizationId)
        .eq("id", fromValue)
        .maybeSingle(),
  );
  const current = archivedChannel(currentRead as never);
  if (current.erro) return { ok: false, code: "update_failed" };
  if (!current.arquivado) return { ok: false, code: "numero_atual_ainda_ativo" };

  const newRead = await queryTolerantToMissingArchived(
    () =>
      db
        .from("channel_sessions")
        .select("id, archived_at")
        .eq("organization_id", organizationId)
        .eq("id", newChannelSessionId)
        .maybeSingle(),
    () =>
      db
        .from("channel_sessions")
        .select("id")
        .eq("organization_id", organizationId)
        .eq("id", newChannelSessionId)
        .maybeSingle(),
  );
  if (newRead.error || !newRead.data) {
    return { ok: false, code: "numero_novo_invalido" };
  }
  if (archivedChannel(newRead as never).arquivado) {
    return { ok: false, code: "numero_novo_invalido" };
  }

  const { data: occupants, error: occupantsError } = await db
    .from("ai_routers")
    .select("id")
    .eq("organization_id", organizationId)
    .eq("channel_session_id", newChannelSessionId)
    .limit(1);
  if (occupantsError) return { ok: false, code: "update_failed" };
  if ((occupants ?? []).length > 0) {
    return { ok: false, code: "numero_novo_ja_tem_roteador" };
  }

  const { error: updateError } = await db
    .from("ai_routers")
    .update({ channel_session_id: newChannelSessionId })
    .eq("id", routerId)
    .eq("organization_id", organizationId);
  if (updateError) {


    if (updateError.code === "23505") {
      return { ok: false, code: "numero_novo_ja_tem_roteador" };
    }
    return { ok: false, code: "update_failed" };
  }



  void audit({
    action: "ai.router_channel_moved",
    actorUserId: params.quemMoveu?.userId ?? null,
    actorApiTokenId: params.quemMoveu?.apiTokenId ?? null,
    organizationId,
    resourceType: "ai_router",
    resourceId: routerId,
    requestId: params.quemMoveu?.requestId ?? null,
    metadata: { de: fromValue, para: newChannelSessionId, router_name: row.name },
  });

  return { ok: true, de: fromValue, para: newChannelSessionId, movido: true };
}
