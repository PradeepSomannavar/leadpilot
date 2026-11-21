/** NEGÓCIO ABERTO DUPLICADO — a MESMA regra, duas portas (issue #1751). */
import type { SupabaseClient } from "@supabase/supabase-js";

/** O código que vai em `meta.avisos` — literal, porque é contrato da API: */
export const AVISO_NEGOCIO_ABERTO_EXISTENTE = "negocio_aberto_existente";

/** O que a tela linka: id para a URL, título para o texto do link. */
export interface NegocioAbertoExistente {
  id: string;
  title: string;
}

/** Forma mínima que as DUAS portas leem — o quadro tem bem mais campos. */
export interface NegocioLegivel {
  id: string;
  title: string;
  pipeline_id?: string | null;
  contact_id?: string | null;
  status?: string | null;
}

type AlvoDoQuadro = {
  pipelineId: string;
  contactId: string | null | undefined;
};

/** A porta da TELA: filtra a lista de negócios que o diálogo já recebeu. */
export function negocioAbertoNoQuadro(
  leads: ReadonlyArray<NegocioLegivel>,
  alvo: AlvoDoQuadro,
): NegocioAbertoExistente | null {
  if (!alvo.contactId) return null;
  const achado = leads.find(
    (l) =>
      l.pipeline_id === alvo.pipelineId && l.contact_id === alvo.contactId && l.status === "open",
  );
  return achado ? { id: achado.id, title: achado.title } : null;
}

type AlvoDaRota = {
  organizationId: string;
  contactId: string;
  pipelineId: string;
};

/** A porta da API: a MESMA pergunta, feita ao banco antes do INSERT. */
export async function negocioAbertoExistente(
  supabase: SupabaseClient,
  alvo: AlvoDaRota,
): Promise<NegocioAbertoExistente | null> {
  const { data, error } = await supabase
    .from("crm_leads")
    .select("id, title")
    .eq("organization_id", alvo.organizationId)
    .eq("contact_id", alvo.contactId)
    .eq("pipeline_id", alvo.pipelineId)
    .eq("status", "open")
    .limit(1)
    .maybeSingle();

  if (error) {
    console.error("[leads.duplicado] falha ao procurar negócio aberto", error.message);
    return null;
  }
  if (!data) return null;
  return { id: String(data.id), title: String(data.title) };
}
