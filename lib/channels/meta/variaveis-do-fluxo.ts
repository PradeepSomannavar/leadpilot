import { z } from "zod";

import { resolverVariaveis } from "@/lib/variaveis/resolvedor";

import { slotKey } from "./build-components";
import type { ParamSlot, TemplateContract } from "./template-contract";

export const fonteDeVariavelSchema = z.discriminatedUnion("kind", [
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
export type FonteDeVariavel = z.infer<typeof fonteDeVariavelSchema>;

export const variaveisDoModeloSchema = z.record(z.string().min(1).max(40), fonteDeVariavelSchema);
export type VariaveisDoModelo = z.infer<typeof variaveisDoModeloSchema>;

export interface DadosParaVariaveis {
  nomeDoContato: string | null;
  camposDoNegocio: Record<string, unknown>;
}

export function variavelPreenchivelPeloFluxo(slot: ParamSlot): boolean {
  return (
    slot.expects === "text" && (slot.address.kind === "body" || slot.address.kind === "header")
  );
}

export function valorParaParametro(raw: string): string {
  return raw.replace(/\s+/g, " ").trim().slice(0, 200);
}

function nameToGreet(name: string | null): string | null {
  return name !== null && /\p{L}/u.test(name) ? name : null;
}

export function valorDaFonte(source: FonteDeVariavel, data: DadosParaVariaveis): string | null {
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

export function descreverFonte(sourceLocal: FonteDeVariavel): string {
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

export type ResolucaoDasVariaveis =
  { ok: true; values: Record<string, string> } | { ok: false; problemas: string[] };

export function resolverVariaveisDoModelo(
  contract: TemplateContract,
  variables: VariaveisDoModelo | undefined,
  dataLocal: DadosParaVariaveis,
): ResolucaoDasVariaveis {
  const values: Record<string, string> = {};
  const problems: string[] = [];
  for (const slot of contract.slots) {
    const label = labelOfVariable(slot);
    if (!variavelPreenchivelPeloFluxo(slot)) {
      problems.push(`${label} isn't text, and the flow only fills in text`);
      continue;
    }
    const keyLocal = slotKey(slot.address, slot.key);
    const sourceLocal2 = variables?.[keyLocal];
    if (!sourceLocal2) {
      problems.push(`${label} without a source chosen in the step`);
      continue;
    }
    const rawLocal = valorDaFonte(sourceLocal2, dataLocal);
    const value = rawLocal === null ? "" : valorParaParametro(rawLocal);
    if (!value) {
      problems.push(`${label} empty for this contact (${descreverFonte(sourceLocal2)})`);
      continue;
    }
    values[keyLocal] = value;
  }
  return problems.length > 0 ? { ok: false, problemas: problems } : { ok: true, values };
}
