
import type { SupabaseClient } from "@supabase/supabase-js";

import { attachPipelineFields, valueWithLabel } from "@/lib/automation/campos-do-render";
import { valorDoCampoDeMoeda } from "@/lib/leads/campo-de-moeda";
import { camposDoFunil, escopoDoCampo } from "@/lib/leads/campos-do-funil";
import type { CustomFieldDef } from "@/lib/schemas/settings";


export function camposMarcadosNoResumo(settings: Record<string, unknown> | null | undefined): CustomFieldDef[] {
  return camposDoFunil(settings).filter(
    (field) =>
      field.mostrar_no_resumo_da_passagem === true &&
      escopoDoCampo(field) === "negocio" &&
      field.type !== "file",
  );
}


export interface LeitorDeLinhas {
  query<L extends Record<string, unknown>>(
    text: string,
    values?: readonly unknown[],
  ): Promise<{ rows: L[] }>;
}


function textOfValue(
  field: CustomFieldDef,
  value: unknown,
  context: Record<string, unknown>,
  currency: string | null,
): string | null {
  if (value === null || value === undefined) return null;
  if (typeof value === "boolean") return value ? "Yes" : "No";
  const withLabel = valueWithLabel(context, field.key, value);
  if (Array.isArray(withLabel)) return null;
  if (typeof withLabel === "number") {
    if (field.type === "currency" && currency !== null) return valorDoCampoDeMoeda(withLabel, currency);
    return String(withLabel);
  }
  if (typeof withLabel !== "string") return null;
  const text = withLabel.trim();
  return text === "" ? null : text;
}


export function camposDoCardParaResumo(
  settings: Record<string, unknown> | null | undefined,
  customFields: unknown,
  options: { moeda?: string | null } = {},
): Record<string, string> {
  const output: Record<string, string> = {};
  if (!customFields || typeof customFields !== "object" || Array.isArray(customFields)) return output;
  const markedItems = camposMarcadosNoResumo(settings);
  if (markedItems.length === 0) return output;

  const values = customFields as Record<string, unknown>;


  const context: Record<string, unknown> = {};
  attachPipelineFields(context, markedItems);
  const currency = options.moeda ?? null;

  for (const field of markedItems) {
    const text = textOfValue(field, values[field.key], context, currency);
    if (text === null) continue;
    output[field.label] = text;
  }
  return output;
}


interface DealCard {
  pipeline_id: string | null;
  custom_fields: unknown;
}


async function summaryOfCard(
  admin: SupabaseClient,
  organizationId: string,
  card: DealCard,
): Promise<Record<string, string>> {
  if (typeof card.pipeline_id !== "string") return {};
  try {
    const { data: pipeline } = await admin
      .from("crm_pipelines")
      .select("settings")
      .eq("organization_id", organizationId)
      .eq("id", card.pipeline_id)
      .maybeSingle();
    const settings = (pipeline as { settings?: Record<string, unknown> | null } | null)?.settings ?? null;
    if (camposMarcadosNoResumo(settings).length === 0) return {};


    const { data: org } = await admin
      .from("organizations")
      .select("currency")
      .eq("id", organizationId)
      .maybeSingle();
    const currency = (org as { currency?: string | null } | null)?.currency ?? null;

    return camposDoCardParaResumo(settings, card.custom_fields, { moeda: currency });
  } catch {
    return {};
  }
}


export async function camposDoCardDoContato(
  admin: SupabaseClient,
  organizationId: string,
  contactId: string | null | undefined,
): Promise<Record<string, string>> {
  if (!contactId) return {};
  try {
    const { data } = await admin
      .from("crm_leads")
      .select("pipeline_id, custom_fields")
      .eq("organization_id", organizationId)
      .eq("contact_id", contactId)
      .eq("status", "open")
      .order("updated_at", { ascending: false })
      .order("id", { ascending: false })
      .limit(1)
      .maybeSingle();
    const card = data as DealCard | null;
    if (!card) return {};
    return await summaryOfCard(admin, organizationId, card);
  } catch {
    return {};
  }
}


export async function camposDoCardDoLead(
  admin: SupabaseClient,
  organizationId: string,
  leadId: string | null | undefined,
): Promise<Record<string, string>> {
  if (!leadId) return {};
  try {
    const { data } = await admin
      .from("crm_leads")
      .select("pipeline_id, custom_fields")
      .eq("organization_id", organizationId)
      .eq("id", leadId)
      .maybeSingle();
    const card = data as DealCard | null;
    if (!card) return {};
    return await summaryOfCard(admin, organizationId, card);
  } catch {
    return {};
  }
}


export async function camposDoCardDoContatoNoBanco(
  reader: LeitorDeLinhas,
  organizationId: string,
  contactId: string | null | undefined,
): Promise<Record<string, string>> {
  if (!contactId) return {};
  try {
    const { rows } = await reader.query<{
      settings: Record<string, unknown> | null;
      custom_fields: unknown;
      moeda: string | null;
    }>(
      `select p.settings as settings, l.custom_fields as custom_fields, o.currency as moeda
         from crm_leads l
         join crm_pipelines p on p.id = l.pipeline_id and p.organization_id = l.organization_id
         join organizations o on o.id = l.organization_id
        where l.organization_id = $1 and l.contact_id = $2 and l.status = 'open'
        order by l.updated_at desc, l.id desc
        limit 1`,
      [organizationId, contactId],
    );
    const card = rows[0];
    if (!card) return {};
    return camposDoCardParaResumo(card.settings, card.custom_fields, { moeda: card.moeda });
  } catch {
    return {};
  }
}
