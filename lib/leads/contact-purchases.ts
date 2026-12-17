
import { pipelineFields, fieldsByScope, settingsDoEmbed } from "@/lib/leads/pipeline-fields";
import type { CustomFieldDef } from "@/lib/schemas/settings";


export interface PurchaseField {
  chave: string;
  rotulo: string;
  valor: string;
}


export interface ContactPurchase {
  id: string;
  pipeline_id: string;
  title: string;

  value_cents: number | null;

  recurring_value_cents: number | null;
  recurring_period: string | null;
  recurring_months: number | null;
  currency: string | null;

  closed_at: string;

  campos: PurchaseField[];
}


export interface WonLeadRow {
  id: string;
  pipeline_id: string;
  title: string;
  status: string;
  value_cents: number | null;
  recurring_value_cents?: number | null;
  recurring_period?: string | null;
  recurring_months?: number | null;
  currency: string | null;
  closed_at: string | null;
  custom_fields: Record<string, unknown> | null;
  crm_pipelines?: unknown;
}


export function onlyPurchases(rows: readonly WonLeadRow[]): WonLeadRow[] {
  return rows
    .filter((row) => row.status === "won")
    .sort((a, b) => timeOf(b.closed_at) - timeOf(a.closed_at));
}

function timeOf(iso: string | null): number {
  if (!iso) return Number.NEGATIVE_INFINITY;
  const t = new Date(iso).getTime();
  return Number.isNaN(t) ? Number.NEGATIVE_INFINITY : t;
}


export function readableValue(
  value: unknown,
  options: CustomFieldDef["options"] = undefined,
): string | null {
  if (value == null) return null;
  if (Array.isArray(value)) {
    const parts = value.map((v) => readableValue(v, options)).filter((v): v is string => !!v);
    return parts.length > 0 ? parts.join(", ") : null;
  }
  if (typeof value === "boolean") return value ? "Yes" : "No";
  if (typeof value === "number") return String(value);
  if (typeof value === "string") {
    const text = value.trim();
    if (text === "") return null;
    return options?.find((option) => option.value === text)?.label ?? text;
  }
  return null;
}


function definitionsOfPipeline(embed: unknown): Map<string, CustomFieldDef> {
  const fields: CustomFieldDef[] = fieldsByScope(pipelineFields(settingsDoEmbed(embed)), "negocio");
  return new Map(fields.map((field) => [field.key, field]));
}


export function pipelineDealFields(pipelines: readonly unknown[]): CustomFieldDef[] {
  const byKey = new Map<string, CustomFieldDef>();
  for (const pipeline of pipelines) {
    for (const field of fieldsByScope(pipelineFields(settingsDoEmbed(pipeline)), "negocio")) {
      if (!byKey.has(field.key)) byKey.set(field.key, field);
    }
  }
  return [...byKey.values()];
}


export function buildPurchases(
  rows: readonly WonLeadRow[],
  keysSelected: readonly string[] = [],
): ContactPurchase[] {
  const keys = keysSelected.slice(0, 3);
  return onlyPurchases(rows).map((row) => {
    const definitions = definitionsOfPipeline(row.crm_pipelines);
    const values = row.custom_fields ?? {};
    const fields: PurchaseField[] = [];
    for (const key of keys) {
      const definition = definitions.get(key);
      const value = readableValue(values[key], definition?.options);
      if (value === null) continue;
      fields.push({ chave: key, rotulo: definition?.label ?? key, valor: value });
    }
    return {
      id: row.id,
      pipeline_id: row.pipeline_id,
      title: row.title,
      value_cents: row.value_cents,
      recurring_value_cents: row.recurring_value_cents ?? null,
      recurring_period: row.recurring_period ?? null,
      recurring_months: row.recurring_months ?? null,
      currency: row.currency,
      closed_at: row.closed_at ?? "",
      campos: fields,
    };
  });
}
