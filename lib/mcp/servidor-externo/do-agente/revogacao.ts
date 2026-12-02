/**
 * A revogação AGENDADA das credenciais por contato — o lado HTTP do que os
 * gatilhos da migration 9095 só marcam (`revogar_apos`).
 */
import type { SupabaseClient } from "@supabase/supabase-js";

import { audit } from "@/lib/audit";
import { logger } from "@/lib/logger";

import { revogarCredencialPorId } from "./credencial";
import type { OpcoesDeRede } from "./oauth";
import { lerServidor, type ServidorDoAgenteComSegredo } from "./registro";

export const LOTE_DE_REVOGACAO = 50;

export const ORCAMENTO_DA_RODADA_MS = 40_000;

const TIMEOUT_OF_REVOCATION_MS = 5_000;

export interface ResultadoDaRodada {
  revogadas: number;
  apagadas: number;
  pedidosPodados: number;
}

export async function revogarVencidas(
  supabase: SupabaseClient,
  options?: OpcoesDeRede & { lote?: number; orcamentoMs?: number },
): Promise<ResultadoDaRodada> {
  const deadline = Date.now() + (options?.orcamentoMs ?? ORCAMENTO_DA_RODADA_MS);
  const network: OpcoesDeRede = {
    ...(options?.fetch ? { fetch: options.fetch } : {}),
    timeoutMs: options?.timeoutMs ?? TIMEOUT_OF_REVOCATION_MS,
  };
  const now = new Date().toISOString();
  const { data, error } = await supabase
    .from("contato_mcp_credenciais")
    .select("id, organization_id, servidor_id, contact_id, contacts(is_anonymized)")
    .is("revogado_em", null)
    .lte("revogar_apos", now)
    .order("revogar_apos", { ascending: true })
    .limit(options?.lote ?? LOTE_DE_REVOGACAO);
  if (error) throw new Error(error.message);

  let revoked = 0;
  let deleted = 0;
  for (const row of (data ?? []) as Array<Record<string, unknown>>) {
    if (Date.now() >= deadline) break;
    const organizationId = String(row.organization_id);
    const contactId = row.contact_id as string;
    const server = await lerServidor(supabase, organizationId, String(row.servidor_id));
    const anonymized = (row.contacts as { is_anonymized?: boolean } | null)?.is_anonymized === true;
    if (!server) {
      await supabase.from("contato_mcp_credenciais").delete().eq("organization_id", organizationId).eq("id", String(row.id));
      deleted += 1;
      continue;
    }
    const r = await revogarCredencialPorId(supabase, server, String(row.id), {
      ...network,
      ...(anonymized ? { apagar: true } : {}),
    });
    if (!r) continue;
    if (anonymized) deleted += 1;
    else revoked += 1;
    void audit({
      action: "contact.mcp_acesso_revogado",
      organizationId,
      resourceType: "contact",
      resourceId: contactId,
      metadata: {
        servidor_id: server.id,
        motivo: anonymized ? "lgpd_anonimizacao" : "encerramento_da_conversa",
        revogada_no_terceiro: r.revogadaNoTerceiro,
      },
    });
  }

  const oneDayAgo = new Date(Date.now() - 24 * 60 * 60 * 1000).toISOString();
  const prune = await supabase
    .from("mcp_oauth_pedidos")
    .delete({ count: "exact" })
    .lt("expira_em", oneDayAgo);
  if (prune.error) {
    logger.warn("poda dos pedidos de autorizacao MCP falhou", { error: prune.error.message });
  }
  return { revogadas: revoked, apagadas: deleted, pedidosPodados: prune.count ?? 0 };
}

/**
 * Revoga no terceiro e APAGA todos os acessos vivos de um servidor, com a
 * configuração que o emitiu (`servidor`, lido antes de qualquer mudança).
 */
export async function revogarAcessosDoServidor(
  supabase: SupabaseClient,
  server: ServidorDoAgenteComSegredo,
  options?: OpcoesDeRede,
): Promise<number> {
  await supabase.from("mcp_oauth_pedidos").delete().eq("organization_id", server.organizationId).eq("servidor_id", server.id);
  const { data } = await supabase
    .from("contato_mcp_credenciais")
    .select("id")
    .eq("organization_id", server.organizationId)
    .eq("servidor_id", server.id)
    .is("revogado_em", null);
  let revoked = 0;
  for (const row of (data ?? []) as Array<{ id: string }>) {
    if (await revogarCredencialPorId(supabase, server, row.id, { ...options, apagar: true })) revoked += 1;
  }
  return revoked;
}


export async function revogarAcessosDoContato(
  supabase: SupabaseClient,
  organizationId: string,
  contactId: string,
  options?: OpcoesDeRede,
): Promise<number> {
  const { data } = await supabase
    .from("contato_mcp_credenciais")
    .select("id, servidor_id")
    .eq("organization_id", organizationId)
    .eq("contact_id", contactId)
    .is("revogado_em", null);
  let revoked = 0;
  for (const row of (data ?? []) as Array<{ id: string; servidor_id: string }>) {
    const server = await lerServidor(supabase, organizationId, row.servidor_id);
    if (!server) continue;
    const r = await revogarCredencialPorId(supabase, server, row.id, {
      timeoutMs: TIMEOUT_OF_REVOCATION_MS,
      ...options,
      apagar: true,
    });
    if (!r) continue;
    revoked += 1;
    void audit({
      action: "contact.mcp_acesso_revogado",
      organizationId,
      resourceType: "contact",
      resourceId: contactId,
      metadata: { servidor_id: server.id, motivo: "exclusao_do_contato", revogada_no_terceiro: r.revogadaNoTerceiro },
    });
  }
  return revoked;
}
