/**
 * O negócio ABERTO do contato num funil — o DEGRAU que a automação (#958, #992)
 * e a captação por webhook (#3101) compartilham.
 */
import type { SupabaseClient } from "@supabase/supabase-js";

/** O que a linha do negócio traz de volta. */
export interface NegocioAbertoNoFunil {
  id: string;
  contact_id: string | null;
  title: string | null;
  custom_fields: Record<string, unknown>;
  stage_id: string | null;
  /**
   * O `external_id` que JÁ identifica este card, ou `null` para um card sem
   * identidade de integração (#3366).
   */
  external_id: string | null;
  /** A fonte de webhook dona do card, ou `null` (card da conversa, manual...). */
  webhook_source_id: string | null;
}

export async function negocioAbertoDoContato(
  admin: SupabaseClient,
  organizationId: string,
  contactId: string,
  pipelineId: string,
): Promise<NegocioAbertoNoFunil | null> {
  const { data } = await admin
    .from("crm_leads")
    .select("id, contact_id, title, custom_fields, stage_id, external_id, webhook_source_id")
    .eq("organization_id", organizationId)
    .eq("contact_id", contactId)
    .eq("pipeline_id", pipelineId)
    .eq("status", "open")
    .order("created_at", { ascending: false })
    .limit(1)
    .maybeSingle();
  return (data as NegocioAbertoNoFunil | null) ?? null;
}
