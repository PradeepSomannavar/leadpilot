/**
 * CAMPANHA COM MODELO APROVADO — de onde sai cada variável, e o valor de cada
 * contato (issue #1330, fatia 4; migration 0710).
 */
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

/** Texto fixo, igual para todos os destinatários. */
const fonteFixaSchema = z.strictObject({
  kind: z.literal("fixed"),
  value: z.string().trim().min(1, "Write the fixed text").max(1000),
});

export const fonteDaCampanhaSchema = z.discriminatedUnion("kind", [
  ...fonteDeVariavelSchema.options,
  fonteFixaSchema,
]);
export type FonteDaCampanha = z.infer<typeof fonteDaCampanhaSchema>;

/** `slotKey` → origem. Chave nunca é valor. */
export const variaveisDaCampanhaSchema = z.record(z.string().min(1).max(40), fonteDaCampanhaSchema);
export type VariaveisDaCampanha = z.infer<typeof variaveisDaCampanhaSchema>;

const MIDIA = new Set(["image", "video", "document"]);

/** O tipo de valor que a variável espera, do ponto de vista de quem escolhe a origem. */
export type TipoDaVariavel = "texto" | "midia" | "sufixo_de_link" | "cupom" | "nao_suportada";

export function tipoDaVariavel(slot: ParamSlot): TipoDaVariavel {
  if (slot.address.kind === "card") return "nao_suportada";
  if (MIDIA.has(slot.expects)) return "midia";
  if (slot.expects === "url_suffix") return "sufixo_de_link";
  if (slot.expects === "coupon_code") return "cupom";
  if (slot.expects === "text") return "texto";
  // Moeda e data/hora: a plataforma pede objeto próprio, e nem contato nem
  // negócio têm de onde tirar um.
  return "nao_suportada";
}

/** As origens que fazem sentido para a variável — a tela só oferece estas. */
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

function ehLinkPublico(valor: string): boolean {
  try {
    const u = new URL(valor);
    return u.protocol === "https:" && u.hostname.length > 0;
  } catch {
    return false;
  }
}

/** Como a variável aparece numa frase para quem opera: `{{1}}`, `{{1}} do cabeçalho`… */
export function rotuloDaVariavel(slot: ParamSlot): string {
  switch (slot.address.kind) {
    case "header":
      return MIDIA.has(slot.expects) ? "the header media" : `{{${slot.key}}} in the header`;
    case "button":
      return `{{${slot.key}}} in button ${slot.address.index + 1}`;
    case "card":
      return `{{${slot.key}}} in card ${slot.address.cardIndex + 1}`;
    default:
      return `{{${slot.key}}}`;
  }
}

/** O que impede SALVAR o mapa — conferido antes de qualquer contato: */
export function problemasDoMapa(contrato: TemplateContract, variaveis: VariaveisDaCampanha): string[] {
  const problemas: string[] = [];
  for (const slot of contrato.slots) {
    const rotulo = rotuloDaVariavel(slot);
    const permitidas = origensPermitidas(slot);
    if (permitidas.length === 0) {
      problemas.push(`${rotulo}: this type of variable can't be filled in by a campaign yet`);
      continue;
    }
    const fonte = variaveis[slotKey(slot.address, slot.key)];
    if (!fonte) {
      problemas.push(`${rotulo}: choose where the value comes from`);
      continue;
    }
    if (!permitidas.includes(fonte.kind)) {
      problemas.push(`${rotulo}: this source doesn't work for this type of variable`);
      continue;
    }
    if (tipoDaVariavel(slot) === "midia" && fonte.kind === "fixed" && !ehLinkPublico(fonte.value)) {
      problemas.push(`${rotulo}: use a public link that starts with https://`);
    }
  }
  return problemas;
}

function valorDaFonte(fonte: FonteDaCampanha, dados: DadosParaVariaveis): string | null {
  // As outras três são exatamente as do fluxo — mesma regra de nome de gente.
  return fonte.kind === "fixed" ? fonte.value : valorDaFonteDoFluxo(fonte, dados);
}

function descrever(fonte: FonteDaCampanha): string {
  return fonte.kind === "fixed" ? "fixed text" : descreverFonte(fonte);
}

export type ResolucaoDaCampanha =
  | { ok: true; values: Record<string, string> }
  | { ok: false; problemas: string[] };

/**
 * Os valores de TODAS as variáveis para ESTE contato, ou o que impede o envio.
 * Modelo sem variável devolve `{ ok: true, values: {} }`.
 */
export function resolverValoresDaCampanha(
  contrato: TemplateContract,
  variaveis: VariaveisDaCampanha,
  dados: DadosParaVariaveis,
): ResolucaoDaCampanha {
  const values: Record<string, string> = {};
  const problemas: string[] = [];
  for (const slot of contrato.slots) {
    const rotulo = rotuloDaVariavel(slot);
    const chave = slotKey(slot.address, slot.key);
    const fonte = variaveis[chave];
    if (!fonte || !origensPermitidas(slot).includes(fonte.kind)) {
      problemas.push(`${rotulo} without a valid source`);
      continue;
    }
    const bruto = valorDaFonte(fonte, dados);
    // Mídia é link: não passa pela limpeza de espaços (que cortaria em 200).
    const valor =
      bruto === null ? "" : tipoDaVariavel(slot) === "midia" ? bruto.trim() : valorParaParametro(bruto);
    if (!valor) {
      problemas.push(`${rotulo} empty for this contact (${descrever(fonte)})`);
      continue;
    }
    values[chave] = valor;
  }
  return problemas.length > 0 ? { ok: false, problemas } : { ok: true, values };
}

/** As chaves de campo do negócio que o mapa lê — a consulta só puxa `custom_fields` quando há alguma. */
export function camposDoNegocioUsados(variaveis: VariaveisDaCampanha): string[] {
  return [
    ...new Set(
      Object.values(variaveis)
        .filter((f): f is Extract<FonteDaCampanha, { kind: "lead_custom" }> => f.kind === "lead_custom")
        .map((f) => f.key),
    ),
  ];
}

/** O texto que fica na conversa: cabeçalho + corpo com os valores DESTE contato. */
export function textoDoModeloParaAConversa(
  definicao: { name: string; language: string; parameterFormat?: string | null; components: unknown },
  values: Record<string, string>,
): string {
  return renderTemplateBody(definicao.components, values, {
    name: definicao.name,
    language: definicao.language,
    ...(definicao.parameterFormat ? { parameterFormat: definicao.parameterFormat } : {}),
  });
}

/** O que muda no pedido de envio entre texto livre e modelo — o resto é igual. */
export type ConteudoDoEnvio =
  | { type: "text"; body: string }
  | {
      type: "template";
      body: string;
      template_name: string;
      template_language: string;
      template_values: Record<string, string>;
    };
