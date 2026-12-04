
import type { SupabaseClient } from "@supabase/supabase-js";

import {
  MENSAGEM_PROVEDOR_DESLIGADO,
  provedorDesligadoNaInstalacao,
} from "@/lib/ai/pontos/provedores-oferecidos";

export interface EscopoDaVersao {
  pipeline_ids?: string[];
  knowledge_source_ids?: string[];

  skill_names?: string[] | null;

  credential_id?: string | null;
  channel_session_id?: string | null;

  provider?: string;
}

export type ResultadoDoEscopo =
  | { ok: true }
  | { ok: false; campo: "provider"; ausentes: string[] }
  | {
      ok: false;
      campo:
        | "pipeline_ids"
        | "knowledge_source_ids"
        | "skill_names"
        | "credential_id"
        | "channel_session_id";
      ausentes: string[];
    };

/** Confere que todo id do escopo existe NESTA organização. */
export async function validarEscopoDaVersao(
  supabase: SupabaseClient,
  organizationId: string,
  scope: EscopoDaVersao,
): Promise<ResultadoDoEscopo> {
  // O `supabase` aqui é o cliente de serviço em todo chamador; com o de sessão,
  // a leitura do módulo falha e a assinatura é recusada (falha fechada).
  if (await provedorDesligadoNaInstalacao(supabase, scope.provider)) {
    return { ok: false, campo: "provider", ausentes: [scope.provider ?? ""] };
  }

  const pipelines = scope.pipeline_ids ?? [];
  if (pipelines.length > 0) {
    const { data } = await supabase
      .from("crm_pipelines")
      .select("id")
      .eq("organization_id", organizationId)
      .in("id", pipelines);
    const foundItems = new Set(((data ?? []) as Array<{ id: string }>).map((r) => r.id));
    const missing = pipelines.filter((id) => !foundItems.has(id));
    if (missing.length > 0) return { ok: false, campo: "pipeline_ids", ausentes: missing };
  }

  const materials = scope.knowledge_source_ids ?? [];
  if (materials.length > 0) {


    const { data } = await supabase
      .from("ai_knowledge_sources")
      .select("id")
      .eq("organization_id", organizationId)
      .eq("is_active", true)
      .in("id", materials);
    const foundItems = new Set(((data ?? []) as Array<{ id: string }>).map((r) => r.id));
    const missing = materials.filter((id) => !foundItems.has(id));
    if (missing.length > 0) return { ok: false, campo: "knowledge_source_ids", ausentes: missing };
  }

  const skills = scope.skill_names ?? [];
  if (skills.length > 0) {
    // Uma skill da organização ou de plataforma (`organization_id is null`): a de
    // plataforma vale sem instalar, e marcá-la é escolha legítima.
    const { data } = await supabase
      .from("skill_pointers")
      .select("name")
      .or(`organization_id.eq.${organizationId},organization_id.is.null`)
      .in("name", skills);
    const foundItems = new Set(((data ?? []) as Array<{ name: string }>).map((r) => r.name));
    const missing = skills.filter((name) => !foundItems.has(name));
    if (missing.length > 0) return { ok: false, campo: "skill_names", ausentes: missing };
  }

  // Credencial e canal são referências únicas, e a FK do banco só confere que
  // a linha EXISTE — não que é desta organização.
  const references = [
    ["credential_id", "ai_provider_credentials", scope.credential_id],
    ["channel_session_id", "channel_sessions", scope.channel_session_id],
  ] as const;
  for (const [field, table, id] of references) {
    if (!id) continue;
    const { data } = await supabase
      .from(table)
      .select("id")
      .eq("organization_id", organizationId)
      .eq("id", id)
      .maybeSingle();
    if (!data) return { ok: false, campo: field, ausentes: [id] };
  }

  return { ok: true };
}


export function mensagemDoEscopo(r: Extract<ResultadoDoEscopo, { ok: false }>): string {
  switch (r.campo) {
    case "pipeline_ids":
      return `One of the checked pipelines no longer exists in this organization (${r.ausentes.length}). Reload the page and check again.`;
    case "knowledge_source_ids":
      return `One of the checked materials no longer exists, or was archived (${r.ausentes.length}). Reload the page and check again.`;
    case "skill_names":
      return `One of the checked skills no longer exists in this organization (${r.ausentes.length}). Reload the page and check again.`;
    case "credential_id":
      return "The chosen credential doesn't exist in this organization. Reload the page and choose again.";
    case "channel_session_id":
      return "The chosen connection doesn't exist in this organization. Reload the page and choose again.";
    case "provider":
      return MENSAGEM_PROVEDOR_DESLIGADO;
  }
}


export function codigoDoEscopo(r: Extract<ResultadoDoEscopo, { ok: false }>): string {
  return r.campo === "provider" ? "provedor_desligado" : "validation_failed";
}
