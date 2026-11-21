/** O ESCOPO DE UMA VERSÃO APONTA PARA COISAS QUE EXISTEM. */
import type { SupabaseClient } from "@supabase/supabase-js";

import {
  MENSAGEM_PROVEDOR_DESLIGADO,
  provedorDesligadoNaInstalacao,
} from "@/lib/ai/pontos/provedores-oferecidos";

export interface EscopoDaVersao {
  pipeline_ids?: string[];
  knowledge_source_ids?: string[];
  /**
   * Skills por agente (9107). `null`/ausente = todas, e `[]` = nenhuma: nos dois
   * não há nome para conferir.
   */
  skill_names?: string[] | null;
  /** `null`/ausente = a chave da instalação; não há o que conferir. */
  credential_id?: string | null;
  channel_session_id?: string | null;
  /**
   * O provedor também é escopo: o Zod (compartilhado com o browser) confere que
   * o sistema o CONHECE;
   */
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
  escopo: EscopoDaVersao,
): Promise<ResultadoDoEscopo> {
  // O `supabase` aqui é o cliente de serviço em todo chamador; com o de sessão,
  // a leitura do módulo falha e a assinatura é recusada (falha fechada).
  if (await provedorDesligadoNaInstalacao(supabase, escopo.provider)) {
    return { ok: false, campo: "provider", ausentes: [escopo.provider ?? ""] };
  }

  const funis = escopo.pipeline_ids ?? [];
  if (funis.length > 0) {
    const { data } = await supabase
      .from("crm_pipelines")
      .select("id")
      .eq("organization_id", organizationId)
      .in("id", funis);
    const achados = new Set(((data ?? []) as Array<{ id: string }>).map((r) => r.id));
    const ausentes = funis.filter((id) => !achados.has(id));
    if (ausentes.length > 0) return { ok: false, campo: "pipeline_ids", ausentes };
  }

  const materiais = escopo.knowledge_source_ids ?? [];
  if (materiais.length > 0) {
    // `is_active` entra na conferência: marcar material ARQUIVADO é a mesma
    // configuração muda de marcar um que não existe — o agente não acha nada …
    const { data } = await supabase
      .from("ai_knowledge_sources")
      .select("id")
      .eq("organization_id", organizationId)
      .eq("is_active", true)
      .in("id", materiais);
    const achados = new Set(((data ?? []) as Array<{ id: string }>).map((r) => r.id));
    const ausentes = materiais.filter((id) => !achados.has(id));
    if (ausentes.length > 0) return { ok: false, campo: "knowledge_source_ids", ausentes };
  }

  const skills = escopo.skill_names ?? [];
  if (skills.length > 0) {
    // Uma skill da organização ou de plataforma (`organization_id is null`): a de
    // plataforma vale sem instalar, e marcá-la é escolha legítima.
    const { data } = await supabase
      .from("skill_pointers")
      .select("name")
      .or(`organization_id.eq.${organizationId},organization_id.is.null`)
      .in("name", skills);
    const achados = new Set(((data ?? []) as Array<{ name: string }>).map((r) => r.name));
    const ausentes = skills.filter((nome) => !achados.has(nome));
    if (ausentes.length > 0) return { ok: false, campo: "skill_names", ausentes };
  }

  // Credencial e canal são referências únicas, e a FK do banco só confere que
  // a linha EXISTE — não que é desta organização.
  const referencias = [
    ["credential_id", "ai_provider_credentials", escopo.credential_id],
    ["channel_session_id", "channel_sessions", escopo.channel_session_id],
  ] as const;
  for (const [campo, tabela, id] of referencias) {
    if (!id) continue;
    const { data } = await supabase
      .from(tabela)
      .select("id")
      .eq("organization_id", organizationId)
      .eq("id", id)
      .maybeSingle();
    if (!data) return { ok: false, campo, ausentes: [id] };
  }

  return { ok: true };
}

/** Frase para quem lê na tela — nunca o id cru sem contexto. */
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

/** O código do erro: o provedor desligado tem o seu, como no PUT de `/ai/providers`. */
export function codigoDoEscopo(r: Extract<ResultadoDoEscopo, { ok: false }>): string {
  return r.campo === "provider" ? "provedor_desligado" : "validation_failed";
}
