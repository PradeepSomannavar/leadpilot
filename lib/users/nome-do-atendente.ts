import type { SupabaseClient } from "@supabase/supabase-js";

import { isServiceRoleConfigured } from "@/lib/audit";
import { logger } from "@/lib/logger";
import { createAdminClient } from "@/lib/supabase/admin";

export async function nomesDosAtendentes(
  orgId: string,
  userIds: Array<string | null | undefined>,
): Promise<Map<string, string | null>> {
  const uniqueItems = [...new Set(userIds.filter((id): id is string => Boolean(id)))];
  if (uniqueItems.length === 0) return new Map();

  if (!isServiceRoleConfigured()) {
    logger.info("[nome-do-atendente] sem service role: o nome do atendente não é resolvido", {
      atendentes: uniqueItems.length,
    });
    return new Map();
  }

  return nomesDosAtendentesCom(createAdminClient(), orgId, uniqueItems);
}

/**
 * O mesmo, com o admin client de quem chama — o MCP já recebe um no contexto
 * (`ctx.supabase`). A regra de vínculo é a mesma:
 */
export async function nomesDosAtendentesCom(
  admin: SupabaseClient,
  orgId: string,
  userIds: Array<string | null | undefined>,
): Promise<Map<string, string | null>> {
  const uniqueItemsLocal = [...new Set(userIds.filter((id): id is string => Boolean(id)))];
  if (uniqueItemsLocal.length === 0) return new Map();

  const names = new Map<string, string | null>(uniqueItemsLocal.map((id) => [id, null]));

  try {
    const { data, error } = await admin.rpc("fn_nomes_dos_membros", {
      p_org: orgId,
      p_ids: uniqueItemsLocal,
    });
    if (error) {
      logger.warn("[nome-do-atendente] nomes não lidos: nenhum nome resolvido", {
        organizationId: orgId,
        erro: error.message,
      });
      return names;
    }
    for (const row of (data ?? []) as Array<{ user_id?: string; full_name?: string | null }>) {
      if (typeof row.user_id !== "string") continue;
      names.set(row.user_id, row.full_name ?? null);
    }
    return names;
  } catch (err) {
    logger.warn("[nome-do-atendente] leitura de nomes lançou", {
      organizationId: orgId,
      erro: err instanceof Error ? err.message : String(err),
    });
    return names;
  }
}

export async function membrosDaOrganizacao(
  admin: SupabaseClient,
  orgId: string,
  ids: string[],
): Promise<Set<string>> {
  try {
    // `organization_id` filtrado À MÃO: o admin bypassa a RLS.
    const { data, error } = await admin
      .from("user_organizations")
      .select("user_id")
      .eq("organization_id", orgId)
      .in("user_id", ids);
    if (error) throw new Error(error.message);
    return new Set((data ?? []).map((v) => String(v.user_id)));
  } catch (err) {
    logger.warn("[nome-do-atendente] vínculos não lidos: nenhum nome resolvido", {
      organizationId: orgId,
      erro: err instanceof Error ? err.message : String(err),
    });
    return new Set();
  }
}
