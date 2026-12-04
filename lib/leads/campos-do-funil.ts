import { customFieldSchema, type CustomFieldDef } from "@/lib/schemas/settings";


export function camposDoFunil(settings: Record<string, unknown> | null | undefined): CustomFieldDef[] {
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


export type EscopoDoCampo = "negocio" | "contato";


export function escopoDoCampo(field: Pick<CustomFieldDef, "escopo">): EscopoDoCampo {
  return field.escopo === "contato" ? "contato" : "negocio";
}


export function camposPorEscopo(
  fields: CustomFieldDef[],
  scope: EscopoDoCampo,
): CustomFieldDef[] {
  return fields.filter((field) => escopoDoCampo(field) === scope);
}


export function settingsDoEmbed(embed: unknown): Record<string, unknown> | null {
  const target = Array.isArray(embed) ? embed[0] : embed;
  if (!target || typeof target !== "object") return null;
  const settings = (target as { settings?: unknown }).settings;
  if (!settings || typeof settings !== "object" || Array.isArray(settings)) return null;
  return settings as Record<string, unknown>;
}



export function camposDeDataDoNegocio(
  settings: Record<string, unknown> | null | undefined,
): CustomFieldDef[] {
  return camposPorEscopo(camposDoFunil(settings), "negocio").filter((field) => field.type === "date");
}


export function camposDeArquivoDoNegocio(
  settings: Record<string, unknown> | null | undefined,
): CustomFieldDef[] {
  return camposPorEscopo(camposDoFunil(settings), "negocio").filter((field) => field.type === "file");
}


export function campoEhDoContato(
  settings: Record<string, unknown> | null | undefined,
  key: string,
): boolean {
  return camposDoFunil(settings).some((field) => field.key === key && escopoDoCampo(field) === "contato");
}
