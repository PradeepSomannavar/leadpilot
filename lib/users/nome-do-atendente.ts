/** O nome de quem atende — e a declaração de quando ele não pode ser resolvido. */
import type { SupabaseClient } from "@supabase/supabase-js";

import { isServiceRoleConfigured } from "@/lib/audit";
import { logger } from "@/lib/logger";
import { createAdminClient } from "@/lib/supabase/admin";

/**
 * Custo: **uma consulta ao banco** (`public.fn_nomes_dos_membros`, migration
 * 9314), não mais uma requisição HTTP por id único.
 */
export async function nomesDosAtendentes(
  orgId: string,
  userIds: Array<string | null | undefined>,
): Promise<Map<string, string | null>> {
  const unicos = [...new Set(userIds.filter((id): id is string => Boolean(id)))];
  if (unicos.length === 0) return new Map();

  if (!isServiceRoleConfigured()) {
    // Declarado, não acidental: uma linha de log por leitura degradada, e o
    // chamador recebe um mapa VAZIO (não um mapa de nulls), para nunca confundir …
    logger.info("[nome-do-atendente] sem service role: o nome do atendente não é resolvido", {
      atendentes: unicos.length,
    });
    return new Map();
  }

  return nomesDosAtendentesCom(createAdminClient(), orgId, unicos);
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
  const unicos = [...new Set(userIds.filter((id): id is string => Boolean(id)))];
  if (unicos.length === 0) return new Map();

  // Todo id começa SEM nome — quem não tem (nem teve) vínculo com a organização
  // não ganha linha na função, e o mapa continua com a chave para o chamador …
  const nomes = new Map<string, string | null>(unicos.map((id) => [id, null]));

  try {
    const { data, error } = await admin.rpc("fn_nomes_dos_membros", {
      p_org: orgId,
      p_ids: unicos,
    });
    if (error) {
      // Falha de leitura degrada para "ninguém tem nome" (o chamador já trata a
      // ausência), com uma linha de log — nunca um mapa parcial silencioso.
      logger.warn("[nome-do-atendente] nomes não lidos: nenhum nome resolvido", {
        organizationId: orgId,
        erro: error.message,
      });
      return nomes;
    }
    for (const linha of (data ?? []) as Array<{ user_id?: string; full_name?: string | null }>) {
      if (typeof linha.user_id !== "string") continue;
      nomes.set(linha.user_id, linha.full_name ?? null);
    }
    return nomes;
  } catch (err) {
    logger.warn("[nome-do-atendente] leitura de nomes lançou", {
      organizationId: orgId,
      erro: err instanceof Error ? err.message : String(err),
    });
    return nomes;
  }
}

/**
 * Quais destes ids têm (ou tiveram) vínculo com a organização. Falha → conjunto
 * vazio (ninguém ganha nome).
 */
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
