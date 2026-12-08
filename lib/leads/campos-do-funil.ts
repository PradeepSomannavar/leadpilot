import { customFieldSchema, type CustomFieldDef } from "@/lib/schemas/settings";


export function pipelineFields(settings: Record<string, unknown> | null | undefined): CustomFieldDef[] {
  if (!settings) return [];
  const raw = settings.fields;
  if (!Array.isArray(raw)) return [];
  const out: CustomFieldDef[] = [];
  for (const item of raw) {
    const parsed = customFieldSchema.safeParse(item);
    if (parsed.success) out.push(parsed.data);
  }
  return out;
}


export type FieldScope = "negocio" | "contato";


export function fieldScope(field: Pick<CustomFieldDef, "escopo">): FieldScope {
  return field.escopo === "contato" ? "contato" : "negocio";
}


export function fieldsByScope(
  fields: CustomFieldDef[],
  scope: FieldScope,
): CustomFieldDef[] {
  return fields.filter((field) => fieldScope(field) === scope);
}


export function settingsDoEmbed(embed: unknown): Record<string, unknown> | null {
  const target = Array.isArray(embed) ? embed[0] : embed;
  if (!target || typeof target !== "object") return null;
  const settings = (target as { settings?: unknown }).settings;
  if (!settings || typeof settings !== "object" || Array.isArray(settings)) return null;
  return settings as Record<string, unknown>;
}



export function dealDateFields(
  settings: Record<string, unknown> | null | undefined,
): CustomFieldDef[] {
  return fieldsByScope(pipelineFields(settings), "negocio").filter((field) => field.type === "date");
}


export function dealFileFields(
  settings: Record<string, unknown> | null | undefined,
): CustomFieldDef[] {
  return fieldsByScope(pipelineFields(settings), "negocio").filter((field) => field.type === "file");
}


export function isContactField(
  settings: Record<string, unknown> | null | undefined,
  key: string,
): boolean {
  return pipelineFields(settings).some((field) => field.key === key && fieldScope(field) === "contato");
}
