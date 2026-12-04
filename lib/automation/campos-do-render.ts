
import type { SupabaseClient } from "@supabase/supabase-js";

import { camposDoFunil } from "@/lib/leads/campos-do-funil";
import type { CustomFieldDef } from "@/lib/schemas/settings";


export const CAMPOS_DO_FUNIL_NO_CONTEXTO = "campos-do-funil";


export const SEPARADOR_DAS_OPCOES = ", ";


export interface OpcaoDaLista {
  value: string;
  label: string;
}


export function anexarCamposDoFunil(
  context: Record<string, unknown>,
  fields: readonly CustomFieldDef[],
): void {
  const withList = fields.filter((field) => (field.options?.length ?? 0) > 0);
  if (withList.length > 0) context[CAMPOS_DO_FUNIL_NO_CONTEXTO] = withList;
}


export function opcoesDoCampoNoContexto(
  context: Record<string, unknown>,
  key: string,
): readonly OpcaoDaLista[] | null {
  const fields = context[CAMPOS_DO_FUNIL_NO_CONTEXTO];
  if (!Array.isArray(fields)) return null;
  for (const field of fields) {
    if (!field || typeof field !== "object") continue;
    if ((field as { key?: unknown }).key !== key) continue;
    const options = (field as { options?: unknown }).options;
    if (!Array.isArray(options) || options.length === 0) return null;

    const valid = options.filter(
      (option): option is OpcaoDaLista =>
        !!option &&
        typeof option === "object" &&
        typeof (option as { value?: unknown }).value === "string" &&
        typeof (option as { label?: unknown }).label === "string",
    );
    return valid.length > 0 ? valid : null;
  }
  return null;
}


export function valorComRotulo(
  context: Record<string, unknown>,
  key: string,
  value: unknown,
): unknown {
  const options = opcoesDoCampoNoContexto(context, key);
  if (!options) {

    return Array.isArray(value) ? value.join(SEPARADOR_DAS_OPCOES) : value;
  }
  if (Array.isArray(value)) {
    return value.map((item) => labelOfOneValue(options, item)).join(SEPARADOR_DAS_OPCOES);
  }
  if (typeof value !== "string") return value;
  return labelOfOneValue(options, value);
}


function labelOfOneValue(options: readonly OpcaoDaLista[], value: unknown): string {
  const text = typeof value === "string" ? value : String(value ?? "");


  return options.find((option) => option.value === text)?.label ?? text;
}


interface ContextLead {
  pipeline_id?: unknown;
  custom_fields?: unknown;
}


export async function hidratarCamposDoFunil(
  context: Record<string, unknown>,
  admin: SupabaseClient,
  organizationId: string,
): Promise<void> {
  const lead = context.lead;
  if (!lead || typeof lead !== "object") return;
  const row = lead as ContextLead;

  const custom = row.custom_fields;
  if (!custom || typeof custom !== "object" || Array.isArray(custom)) return;
  if (Object.keys(custom as Record<string, unknown>).length === 0) return;

  const pipelineId = typeof row.pipeline_id === "string" ? row.pipeline_id : null;
  if (!pipelineId) return;

  const { data } = await admin
    .from("crm_pipelines")
    .select("settings")
    .eq("organization_id", organizationId)
    .eq("id", pipelineId)
    .maybeSingle();

  const settings = (data as { settings?: Record<string, unknown> | null } | null)?.settings ?? null;
  anexarCamposDoFunil(context, camposDoFunil(settings));
}
