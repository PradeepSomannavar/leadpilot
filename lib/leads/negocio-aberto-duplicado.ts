
import type { SupabaseClient } from "@supabase/supabase-js";


export const AVISO_NEGOCIO_ABERTO_EXISTENTE = "negocio_aberto_existente";


export interface NegocioAbertoExistente {
  id: string;
  title: string;
}


export interface NegocioLegivel {
  id: string;
  title: string;
  pipeline_id?: string | null;
  contact_id?: string | null;
  status?: string | null;
}

type BoardTarget = {
  pipelineId: string;
  contactId: string | null | undefined;
};


export function negocioAbertoNoQuadro(
  leads: ReadonlyArray<NegocioLegivel>,
  target: BoardTarget,
): NegocioAbertoExistente | null {
  if (!target.contactId) return null;
  const found = leads.find(
    (l) =>
      l.pipeline_id === target.pipelineId && l.contact_id === target.contactId && l.status === "open",
  );
  return found ? { id: found.id, title: found.title } : null;
}

type RouteTarget = {
  organizationId: string;
  contactId: string;
  pipelineId: string;
};


export async function negocioAbertoExistente(
  supabase: SupabaseClient,
  target: RouteTarget,
): Promise<NegocioAbertoExistente | null> {
  const { data, error } = await supabase
    .from("crm_leads")
    .select("id, title")
    .eq("organization_id", target.organizationId)
    .eq("contact_id", target.contactId)
    .eq("pipeline_id", target.pipelineId)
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
