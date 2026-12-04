
import { z } from "zod";

import { slotKey } from "@/lib/channels/meta/build-components";
import { renderTemplateBody } from "@/lib/channels/meta/render-template";
import type { ParamSlot, TemplateContract } from "@/lib/channels/meta/template-contract";
import {
  descreverFonte,
  fonteDeVariavelSchema,
  valorDaFonte as valorDaFonteDoFluxo,
  valorParaParametro,
  type DadosParaVariaveis,
} from "@/lib/channels/meta/variaveis-do-fluxo";


const sourceFixedSchema = z.strictObject({
  kind: z.literal("fixed"),
  value: z.string().trim().min(1, "Write the fixed text").max(1000),
});

export const fonteDaCampanhaSchema = z.discriminatedUnion("kind", [
  ...fonteDeVariavelSchema.options,
  sourceFixedSchema,
]);
export type FonteDaCampanha = z.infer<typeof fonteDaCampanhaSchema>;


export const variaveisDaCampanhaSchema = z.record(z.string().min(1).max(40), fonteDaCampanhaSchema);
export type VariaveisDaCampanha = z.infer<typeof variaveisDaCampanhaSchema>;

const MEDIA = new Set(["image", "video", "document"]);


export type TipoDaVariavel = "texto" | "midia" | "sufixo_de_link" | "cupom" | "nao_suportada";

export function tipoDaVariavel(slot: ParamSlot): TipoDaVariavel {
  if (slot.address.kind === "card") return "nao_suportada";
  if (MEDIA.has(slot.expects)) return "midia";
  if (slot.expects === "url_suffix") return "sufixo_de_link";
  if (slot.expects === "coupon_code") return "cupom";
  if (slot.expects === "text") return "texto";


  return "nao_suportada";
}


export function origensPermitidas(slot: ParamSlot): FonteDaCampanha["kind"][] {
  switch (tipoDaVariavel(slot)) {
    case "texto":
      return ["contact_first_name", "contact_name", "lead_custom", "fixed"];
    case "sufixo_de_link":
    case "cupom":
      return ["lead_custom", "fixed"];
    case "midia":
      return ["fixed"];
    case "nao_suportada":
      return [];
  }
}

function isPublicLink(value: string): boolean {
  try {
    const u = new URL(value);
    return u.protocol === "https:" && u.hostname.length > 0;
  } catch {
    return false;
  }
}


export function rotuloDaVariavel(slot: ParamSlot): string {
  switch (slot.address.kind) {
    case "header":
      return MEDIA.has(slot.expects) ? "the header media" : `{{${slot.key}}} in the header`;
    case "button":
      return `{{${slot.key}}} in button ${slot.address.index + 1}`;
    case "card":
      return `{{${slot.key}}} in card ${slot.address.cardIndex + 1}`;
    default:
      return `{{${slot.key}}}`;
  }
}


export function problemasDoMapa(contract: TemplateContract, variables: VariaveisDaCampanha): string[] {
  const problems: string[] = [];
  for (const slot of contract.slots) {
    const label = rotuloDaVariavel(slot);
    const allowed = origensPermitidas(slot);
    if (allowed.length === 0) {
      problems.push(`${label}: this type of variable can't be filled in by a campaign yet`);
      continue;
    }
    const source = variables[slotKey(slot.address, slot.key)];
    if (!source) {
      problems.push(`${label}: choose where the value comes from`);
      continue;
    }
    if (!allowed.includes(source.kind)) {
      problems.push(`${label}: this source doesn't work for this type of variable`);
      continue;
    }
    if (tipoDaVariavel(slot) === "midia" && source.kind === "fixed" && !isPublicLink(source.value)) {
      problems.push(`${label}: use a public link that starts with https://`);
    }
  }
  return problems;
}

function sourceValue(source: FonteDaCampanha, data: DadosParaVariaveis): string | null {

  return source.kind === "fixed" ? source.value : valorDaFonteDoFluxo(source, data);
}

function describe(source: FonteDaCampanha): string {
  return source.kind === "fixed" ? "fixed text" : descreverFonte(source);
}

export type ResolucaoDaCampanha =
  | { ok: true; values: Record<string, string> }
  | { ok: false; problemas: string[] };


export function resolverValoresDaCampanha(
  contract: TemplateContract,
  variables: VariaveisDaCampanha,
  data: DadosParaVariaveis,
): ResolucaoDaCampanha {
  const values: Record<string, string> = {};
  const problems: string[] = [];
  for (const slot of contract.slots) {
    const label = rotuloDaVariavel(slot);
    const key = slotKey(slot.address, slot.key);
    const source = variables[key];
    if (!source || !origensPermitidas(slot).includes(source.kind)) {
      problems.push(`${label} without a valid source`);
      continue;
    }
    const raw = sourceValue(source, data);

    const value =
      raw === null ? "" : tipoDaVariavel(slot) === "midia" ? raw.trim() : valorParaParametro(raw);
    if (!value) {
      problems.push(`${label} empty for this contact (${describe(source)})`);
      continue;
    }
    values[key] = value;
  }
  return problems.length > 0 ? { ok: false, problemas: problems } : { ok: true, values };
}


export function camposDoNegocioUsados(variables: VariaveisDaCampanha): string[] {
  return [
    ...new Set(
      Object.values(variables)
        .filter((f): f is Extract<FonteDaCampanha, { kind: "lead_custom" }> => f.kind === "lead_custom")
        .map((f) => f.key),
    ),
  ];
}


export function textoDoModeloParaAConversa(
  definition: { name: string; language: string; parameterFormat?: string | null; components: unknown },
  values: Record<string, string>,
): string {
  return renderTemplateBody(definition.components, values, {
    name: definition.name,
    language: definition.language,
    ...(definition.parameterFormat ? { parameterFormat: definition.parameterFormat } : {}),
  });
}


export type ConteudoDoEnvio =
  | { type: "text"; body: string }
  | {
      type: "template";
      body: string;
      template_name: string;
      template_language: string;
      template_values: Record<string, string>;
    };
