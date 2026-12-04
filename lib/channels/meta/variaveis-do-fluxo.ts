import { z } from "zod";

import { resolverVariaveis } from "@/lib/variaveis/resolvedor";

import { slotKey } from "./build-components";
import type { ParamSlot, TemplateContract } from "./template-contract";

export const variableSourceSchema = z.discriminatedUnion("kind", [
  z.strictObject({ kind: z.literal("contact_name") }),
  z.strictObject({ kind: z.literal("contact_first_name") }),
  z.strictObject({
    kind: z.literal("lead_custom"),
    key: z
      .string()
      .min(1)
      .max(60)
      .regex(/^[a-z][a-z0-9_]*$/i, "Use letters, numbers and underscore"),
  }),
  z.strictObject({
    kind: z.literal("variavel"),
    chave: z
      .string()
      .min(1)
      .max(60)
      .regex(/^[a-z][a-z0-9_]*(?:\.[a-z0-9_]+)*$/i, "Use letters, numbers, underscore and dot"),
  }),
]);
export type VariableSource = z.infer<typeof variableSourceSchema>;

export const templateVariablesSchema = z.record(z.string().min(1).max(40), variableSourceSchema);
export type TemplateVariables = z.infer<typeof templateVariablesSchema>;

export interface VariableData {
  nomeDoContato: string | null;
  camposDoNegocio: Record<string, unknown>;
}

export function variableFillableByFlow(slot: ParamSlot): boolean {
  return (
    slot.expects === "text" && (slot.address.kind === "body" || slot.address.kind === "header")
  );
}

export function valueForParameter(raw: string): string {
  return raw.replace(/\s+/g, " ").trim().slice(0, 200);
}

function nameToGreet(name: string | null): string | null {
  return name !== null && /\p{L}/u.test(name) ? name : null;
}

export function sourceValue(source: VariableSource, data: VariableData): string | null {
  switch (source.kind) {
    case "contact_name":
      return nameToGreet(data.nomeDoContato);
    case "contact_first_name":
      return nameToGreet(data.nomeDoContato)?.trim().split(/\s+/)[0] ?? null;
    case "lead_custom": {
      const v = data.camposDoNegocio[source.key];
      if (typeof v === "string") return v;
      if (typeof v === "number" && Number.isFinite(v)) return String(v);
      return null;
    }
    case "variavel": {
      const resolved = resolverVariaveis(
        `{{${source.chave}}}`,
        {
          nome: nameToGreet(data.nomeDoContato),
          camposDoNegocio: data.camposDoNegocio,
        },
        { fonte: "fluxo", quandoVazio: "vazio" },
      );
      return resolved.texto.trim() === "" ? null : resolved.texto;
    }
  }
}

export function describeSource(sourceLocal: VariableSource): string {
  switch (sourceLocal.kind) {
    case "contact_name":
      return "contact name";
    case "contact_first_name":
      return "contact's first name";
    case "lead_custom":
      return `deal field "${sourceLocal.key}"`;
    case "variavel":
      return `variável \`{{${sourceLocal.chave}}}\``;
  }
}

function labelOfVariable(slot: ParamSlot): string {
  return slot.address.kind === "header" ? `{{${slot.key}}} in the header` : `{{${slot.key}}}`;
}

export type VariableResolution =
  { ok: true; values: Record<string, string> } | { ok: false; problemas: string[] };

export function resolveTemplateVariables(
  contract: TemplateContract,
  variables: TemplateVariables | undefined,
  dataLocal: VariableData,
): VariableResolution {
  const values: Record<string, string> = {};
  const problems: string[] = [];
  for (const slot of contract.slots) {
    const label = labelOfVariable(slot);
    if (!variableFillableByFlow(slot)) {
      problems.push(`${label} isn't text, and the flow only fills in text`);
      continue;
    }
    const keyLocal = slotKey(slot.address, slot.key);
    const sourceLocal2 = variables?.[keyLocal];
    if (!sourceLocal2) {
      problems.push(`${label} without a source chosen in the step`);
      continue;
    }
    const rawLocal = sourceValue(sourceLocal2, dataLocal);
    const value = rawLocal === null ? "" : valueForParameter(rawLocal);
    if (!value) {
      problems.push(`${label} empty for this contact (${describeSource(sourceLocal2)})`);
      continue;
    }
    values[keyLocal] = value;
  }
  return problems.length > 0 ? { ok: false, problemas: problems } : { ok: true, values };
}
