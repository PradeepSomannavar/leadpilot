import type { SupabaseClient } from "@supabase/supabase-js";

import { CAMADA_RESTRICAO_COMERCIAL } from "@/lib/agent-engine/guardrails/camadas-da-org";

/** Triagem conservadora de valores/negociação, nunca valida preço ou condição. */
const normalizar = (texto: string): string => texto.toLowerCase().normalize("NFD").replace(/[̀-ͯ]/g, "");

const PRECO_NA_ENTRADA: readonly RegExp[] = [
  /\b(?:precos?|prec[io]+s?|custa\w*|custos?|quanto (?:fica|sai|e|seria)|descont\w*|negoci\w*|parcel\w*|pagamento\w*|pagar|pag[ao]s?|pix|boleto\w*|credito|debito|promoc\w*|oferta\w*|orcamento\w*|reais|gratis|gratuit\w*|barat\w*|caro|cobran\w*|cobra(?:m|r|mos)?|reembolso\w*|estorno\w*|investimentos?|mensalidades?|anuidades?|sem juros)\b/u,
  // "valor" só quando é o do produto: "qual o valor?", "valor da consulta" — não "valor nutricional".
  /\bvalor(?:es)?(?=\s*(?:$|[?!.,;]|d[aeo]s?\b|total\b|final\b|a vista\b|pra\b|para\b|com desconto\b))/u,
  /(?:r\$|us\$|\$|€|£)\s*\d/u,
  /\b(?:em|ate|de)\s+\d{1,2}\s*x\b|\b\d{1,2}\s*x\s*(?:de\b|sem juros\b|no cartao\b)/u,
  // "em 10 vezes" é parcela; "2 vezes ao dia" é remédio e não chega aqui.
  /\b(?:em|ate)\s+\d{1,2}\s*vezes\b|\b\d{1,2}\s*vezes\s+no cartao\b/u,
  /\b\d+(?:[.,]\d+)?\s*%\s*off\b/u,
  // ponytail: vírgula com 2 casas é preço ("299,90"); com ponto é data/hora, e não conta.
  /\b\d+,\d{2}\b/u,
  /\b(?:fica|sai|apenas|somente|a partir de)\s*(?:por|em)?\s*\d/u,
];

export function contemAssuntoComercialRestrito(texto: string): boolean {
  const normal = normalizar(texto);
  return PRECO_NA_ENTRADA.some((re) => re.test(normal));
}

/** A trava de SAÍDA (`commercialRestrictionGate`): tudo o que a entrada pega e mais. */
const PRECO_SO_NA_SAIDA: readonly RegExp[] = [
  /(?:r|us)\$|€|£|\b(?:brl|usd|eur)\b/u,
  /\b(?:valor(?:es)?|a vista|descuent\w*|cuotas?|cuesta\w*|precios?|prices?|pricing|costs?|costos?|discounts?|dolar(?:es)?|dollars?|euros?)\b/u,
  /\b(?:por|cada)\s+\d+[.,]\d{2}\b|\b\d+[.,]\d{2}\s*(?:cada|por mes|ao mes|mensais)\b/u,
  /\b(?:honorarios?|abatimentos?|cupo(?:m|ns))\b|\b\d[\d.,]*\s*pesos\b/u,
  // Parcela com o valor colado: "10 vezes de 29", "3x 600", "12x de 150", "12x150".
  // ponytail:
  /\b\d{1,2}\s*vezes\s+de\s+(?:r\$\s*)?\d|\b\d{1,2}\s*x\s*(?:de\s+)?(?:r\$\s*)?(?:\d{3,}|\d+[.,]\d{2})(?![\d/:-])/u,
  // Parcela com espaço e sem "de": "10 vezes 99", "12x 50", "3 vezes 200". O valor tem 2+
  // dígitos e não é seguido de unidade nem frequência ("2x 30 minutos", "3 vezes 10 repetições"). …
  /\b\d{1,2}(?:\s*vezes|x)\s+(?:r\$\s*)?\d{2,}(?![\d/:-]|[.,]\d|\s*(?:x|cm|mm|m|metros?|kg|g|mg|ml|l|h|min|minutos?|horas?|dias?|semanas?|meses|repeti\w*|series?|comprimidos?|gotas?|ao dia|por (?:dia|semana)|diariamente)\b)/u,
  // Inteiro ou milhar com ponto depois de verbo/preposição de preço ("por 1.800",
  // "faço 1800"). Ano, hora, telefone e porcentagem ficam de fora;
  /(?:\b(?:por|faco|fazer|sai a|saindo a)|(?<!\b(?:mais|menos|cerca|acima|alem)\s)\bde)\s+(?!(?:19|20)\d{2}\b)(?:\d{1,3}(?:\.\d{3})+|\d{3,})(?![\d,]|[-/:.]\d|\s*%)/u,
];

/** O maior trecho que a trava mostra: o suficiente para o operador entender, curto para não carregar dado pessoal. */
const TRECHO_MAXIMO = 40;

/** O trecho do texto que acionou a trava de SAÍDA, ou `null` quando nada a aciona. */
export function trechoComercialNaSaida(texto: string): string | null {
  const normal = normalizar(texto);
  for (const re of [...PRECO_NA_ENTRADA, ...PRECO_SO_NA_SAIDA]) {
    const m = re.exec(normal);
    if (!m) continue;
    const fim = m.index + m[0].length;
    const resto = /^\S*/u.exec(normal.slice(fim))?.[0] ?? "";
    return normal.slice(m.index, fim + resto.length).trim().slice(0, TRECHO_MAXIMO);
  }
  return null;
}

export function contemAssuntoComercialNaSaida(texto: string): boolean {
  return trechoComercialNaSaida(texto) !== null;
}

/**
 * A saída deste corpo fica barrada pela restrição comercial? Uma decisão só para
 * os dois caminhos que mandam texto ao cliente:
 */
export async function restricaoComercialBarra(
  body: string,
  lerEscolha: () => Promise<boolean>,
  avisar: (mensagem: string, contexto: Record<string, unknown>) => void,
): Promise<boolean> {
  if (!contemAssuntoComercialNaSaida(body)) return false;
  try {
    return await lerEscolha();
  } catch (err) {
    avisar("commercial restriction not read — treated as on (fail closed)", {
      error: err instanceof Error ? err.message.slice(0, 120) : "erro desconhecido",
    });
    return true;
  }
}

/** A organização ligou "valores e negociação com a equipe" (painel Segurança do agente)? */
export async function comercialExigeHumano(
  db: { query: (sql: string, values: unknown[]) => Promise<{ rows: Array<{ enabled: unknown }> }> },
  organizationId: string,
): Promise<boolean> {
  const { rows } = await db.query(
    "select enabled from org_guardrail_layers where organization_id = $1 and layer = $2",
    [organizationId, CAMADA_RESTRICAO_COMERCIAL],
  );
  return rows[0]?.enabled === true;
}

/** `comercialExigeHumano` para quem só tem o client do Supabase (o atalho inline). Erro LANÇA. */
export async function comercialExigeHumanoViaSupabase(admin: SupabaseClient, organizationId: string): Promise<boolean> {
  const { data, error } = await admin
    .from("org_guardrail_layers")
    .select("enabled")
    .eq("organization_id", organizationId)
    .eq("layer", CAMADA_RESTRICAO_COMERCIAL)
    .maybeSingle();
  if (error) throw new Error(error.message);
  return (data as { enabled?: unknown } | null)?.enabled === true;
}
