
import type { SupabaseClient } from "@supabase/supabase-js";

import { translate } from "@/lib/i18n/dicionario";
import { IDIOMA_PADRAO, type Idioma } from "@/lib/i18n/idiomas";
import { pipelineFields, fieldScope } from "@/lib/leads/campos-do-funil";
import { logger } from "@/lib/logger";
import { camposVisiveis } from "@/lib/schemas/mostrar-quando";
import type { CustomFieldDef } from "@/lib/schemas/settings";


export async function pipelineSettings(
  supabase: SupabaseClient,
  pipelineId: string | null | undefined,
): Promise<unknown> {
  if (!pipelineId) return null;
  try {
    const { data, error } = await supabase
      .from("crm_pipelines")
      .select("settings")
      .eq("id", pipelineId)
      .maybeSingle();
    if (error) return null;
    return (data as { settings?: unknown } | null)?.settings ?? null;
  } catch {
    return null;
  }
}


export interface MissingField {
  chave: string;
  rotulo: string;

  tipo?: CustomFieldDef["type"];
  opcoes?: { value: string; label: string }[];
}


export interface FieldVerdict {
  faltando: MissingField[];
}


export interface WriteDestination {

  stageId?: string | null;

  desfecho?: "won" | "lost" | null;
}

interface FieldsInput {
  lead: Record<string, unknown>;

  settingsDoFunil: unknown;
  destino: WriteDestination;

  motivoDeGanho?: string | null;

  customFieldsPropostos?: Record<string, unknown> | null;

  camposComAnexo?: ReadonlySet<string> | null;

  semAnexosAinda?: boolean;
}


function valueFilled(value: unknown): boolean {
  if (value === undefined || value === null) return false;
  if (typeof value === "string") return value.trim().length > 0;
  if (Array.isArray(value)) return value.length > 0;
  return true;
}


export async function fieldsWithAttachment(
  supabase: SupabaseClient,
  settings: unknown,
  organizationId: string,
  leadId: string,
): Promise<ReadonlySet<string>> {
  const enforceable = pipelineFields(settingsAsRecord(settings)).some(
    (field) => field.type === "file" && field.obrigatorio_em,
  );
  if (!enforceable) return new Set();
  const { data, error } = await supabase
    .from("crm_lead_attachments")
    .select("field_key")
    .eq("organization_id", organizationId)
    .eq("lead_id", leadId);
  if (error) {
    logger.warn("[campos-exigidos] anexos não lidos; o campo de arquivo conta como vazio", {
      leadId,
      erro: error.message,
    });
    return new Set();
  }
  return new Set(((data ?? []) as { field_key: string }[]).map((row) => row.field_key));
}


function settingsAsRecord(settings: unknown): Record<string, unknown> {
  return settings && typeof settings === "object" && !Array.isArray(settings)
    ? (settings as Record<string, unknown>)
    : {};
}


function fieldRequiredInDestination(
  field: CustomFieldDef,
  destination: WriteDestination,
): boolean {
  const rule = field.obrigatorio_em;
  if (!rule) return false;
  if (destination.stageId && rule.etapas?.includes(destination.stageId)) return true;
  if (destination.desfecho === "won" && rule.ao_ganhar) return true;
  if (destination.desfecho === "lost" && rule.ao_perder) return true;
  return false;
}


export function fieldsRequiredAtDestination(
  settingsOfPipeline: unknown,
  destination: WriteDestination,
): CustomFieldDef[] {
  return pipelineFields(settingsAsRecord(settingsOfPipeline)).filter(
    (field) => fieldScope(field) === "negocio" && fieldRequiredInDestination(field, destination),
  );
}


export function validateRequiredFields(entry: FieldsInput): FieldVerdict {
  const missing: MissingField[] = [];
  const settings = settingsAsRecord(entry.settingsDoFunil);
  const values = {
    ...((entry.lead.custom_fields as Record<string, unknown> | null | undefined) ?? {}),
    ...(entry.customFieldsPropostos ?? {}),
  };

  const fields = pipelineFields(settings);
  const visibleItems = new Set(camposVisiveis(fields, values).map((field) => field.key));



  for (const field of fieldsRequiredAtDestination(settings, entry.destino)) {

    if (!visibleItems.has(field.key)) continue;


    if (field.type === "file" && entry.semAnexosAinda) continue;
    const filled =
      field.type === "file"
        ? (entry.camposComAnexo?.has(field.key) ?? false)
        : valueFilled(values[field.key]);
    if (filled) continue;
    missing.push({
      chave: field.key,
      rotulo: field.label,
      tipo: field.type,
      ...(field.options ? { opcoes: field.options } : {}),
    });
  }



  if (
    entry.destino.desfecho === "won" &&
    settings.won_reason_required === true &&
    !valueFilled(entry.motivoDeGanho ?? entry.lead.won_reason)
  ) {
    missing.push({ chave: "won_reason", rotulo: "Win reason" });
  }

  return { faltando: missing };
}


export function requiredFieldsRejection(
  missing: MissingField[],
  language?: Idioma | null,
): { codigo: "required_fields_missing"; mensagem: string } {

  const names = missing
    .map((c) =>
      c.chave === "won_reason" ? translate("Win reason", language ?? IDIOMA_PADRAO) : c.rotulo,
    )
    .join(", ");
  return {
    codigo: "required_fields_missing",
    mensagem: translate(
      "Fill in the required fields before continuing: {campos}.",
      language ?? IDIOMA_PADRAO,
    ).replace("{campos}", names),
  };
}


export function winReasonRejection(input: {
  motivo?: string | null;
  settingsDoFunil: unknown;
  idioma?: Idioma | null;
}): { codigo: "won_reason_invalid"; mensagem: string } | null {
  const reason = (input.motivo ?? "").trim();
  if (reason.length === 0) return null;

  const registered = settingsAsRecord(input.settingsDoFunil).won_reasons;
  if (!Array.isArray(registered) || registered.length === 0) return null;

  const accepted = new Set(
    registered.filter((v): v is string => typeof v === "string"),
  );
  if (accepted.has(reason)) return null;

  return {
    codigo: "won_reason_invalid",
    mensagem: translate(
      "This win reason isn't on the pipeline's list. Choose one of the registered reasons.",
      input.idioma ?? IDIOMA_PADRAO,
    ),
  };
}
