import type { SupabaseClient } from "@supabase/supabase-js";

import { COMMERCIAL_RESTRICTION_LAYER } from "@/lib/agent-engine/guardrails/camadas-da-org";


const normalizeLocal = (text: string): string => text.toLowerCase().normalize("NFD").replace(/[̀-ͯ]/g, "");

const PRICE_IN_INPUT: readonly RegExp[] = [
  /\b(?:precos?|prec[io]+s?|custa\w*|custos?|quanto (?:fica|sai|e|seria)|descont\w*|negoci\w*|parcel\w*|pagamento\w*|pagar|pag[ao]s?|pix|boleto\w*|credito|debito|promoc\w*|oferta\w*|orcamento\w*|reais|gratis|gratuit\w*|barat\w*|caro|cobran\w*|cobra(?:m|r|mos)?|reembolso\w*|estorno\w*|investimentos?|mensalidades?|anuidades?|sem juros)\b/u,

  /\bvalor(?:es)?(?=\s*(?:$|[?!.,;]|d[aeo]s?\b|total\b|final\b|a vista\b|pra\b|para\b|com desconto\b))/u,
  /(?:r\$|us\$|\$|€|£)\s*\d/u,
  /\b(?:em|ate|de)\s+\d{1,2}\s*x\b|\b\d{1,2}\s*x\s*(?:de\b|sem juros\b|no cartao\b)/u,

  /\b(?:em|ate)\s+\d{1,2}\s*vezes\b|\b\d{1,2}\s*vezes\s+no cartao\b/u,
  /\b\d+(?:[.,]\d+)?\s*%\s*off\b/u,
  // ponytail: vírgula com 2 casas é preço ("299,90"); com ponto é data/hora, e não conta.
  /\b\d+,\d{2}\b/u,
  /\b(?:fica|sai|apenas|somente|a partir de)\s*(?:por|em)?\s*\d/u,
];

export function containsRestrictedCommercialSubject(textLocal: string): boolean {
  const normal = normalizeLocal(textLocal);
  return PRICE_IN_INPUT.some((re) => re.test(normal));
}


const PRICE_ONLY_IN_OUTPUT: readonly RegExp[] = [
  /(?:r|us)\$|€|£|\b(?:brl|usd|eur)\b/u,
  /\b(?:valor(?:es)?|a vista|descuent\w*|cuotas?|cuesta\w*|precios?|prices?|pricing|costs?|costos?|discounts?|dolar(?:es)?|dollars?|euros?)\b/u,
  /\b(?:por|cada)\s+\d+[.,]\d{2}\b|\b\d+[.,]\d{2}\s*(?:cada|por mes|ao mes|mensais)\b/u,
  /\b(?:honorarios?|abatimentos?|cupo(?:m|ns))\b|\b\d[\d.,]*\s*pesos\b/u,

  // ponytail:
  /\b\d{1,2}\s*vezes\s+de\s+(?:r\$\s*)?\d|\b\d{1,2}\s*x\s*(?:de\s+)?(?:r\$\s*)?(?:\d{3,}|\d+[.,]\d{2})(?![\d/:-])/u,


  /\b\d{1,2}(?:\s*vezes|x)\s+(?:r\$\s*)?\d{2,}(?![\d/:-]|[.,]\d|\s*(?:x|cm|mm|m|metros?|kg|g|mg|ml|l|h|min|minutos?|horas?|dias?|semanas?|meses|repeti\w*|series?|comprimidos?|gotas?|ao dia|por (?:dia|semana)|diariamente)\b)/u,


  /(?:\b(?:por|faco|fazer|sai a|saindo a)|(?<!\b(?:mais|menos|cerca|acima|alem)\s)\bde)\s+(?!(?:19|20)\d{2}\b)(?:\d{1,3}(?:\.\d{3})+|\d{3,})(?![\d,]|[-/:.]\d|\s*%)/u,
];


const EXCERPT_MAXIMUM = 40;


export function commercialExcerptInOutput(textLocal2: string): string | null {
  const normal = normalizeLocal(textLocal2);
  for (const re of [...PRICE_IN_INPUT, ...PRICE_ONLY_IN_OUTPUT]) {
    const m = re.exec(normal);
    if (!m) continue;
    const end = m.index + m[0].length;
    const rest = /^\S*/u.exec(normal.slice(end))?.[0] ?? "";
    return normal.slice(m.index, end + rest.length).trim().slice(0, EXCERPT_MAXIMUM);
  }
  return null;
}

export function containsCommercialSubjectInOutput(textLocal3: string): boolean {
  return commercialExcerptInOutput(textLocal3) !== null;
}


export async function blocksDueToCommercialRestriction(
  body: string,
  readSelection: () => Promise<boolean>,
  notify: (messageLocal: string, context: Record<string, unknown>) => void,
): Promise<boolean> {
  if (!containsCommercialSubjectInOutput(body)) return false;
  try {
    return await readSelection();
  } catch (err) {
    notify("commercial restriction not read — treated as on (fail closed)", {
      error: err instanceof Error ? err.message.slice(0, 120) : "erro desconhecido",
    });
    return true;
  }
}


export async function commercialRequiresHuman(
  db: { query: (sql: string, values: unknown[]) => Promise<{ rows: Array<{ enabled: unknown }> }> },
  organizationId: string,
): Promise<boolean> {
  const { rows } = await db.query(
    "select enabled from org_guardrail_layers where organization_id = $1 and layer = $2",
    [organizationId, COMMERCIAL_RESTRICTION_LAYER],
  );
  return rows[0]?.enabled === true;
}


export async function commercialRequiresHumanViaSupabase(admin: SupabaseClient, organizationId: string): Promise<boolean> {
  const { data, error } = await admin
    .from("org_guardrail_layers")
    .select("enabled")
    .eq("organization_id", organizationId)
    .eq("layer", COMMERCIAL_RESTRICTION_LAYER)
    .maybeSingle();
  if (error) throw new Error(error.message);
  return (data as { enabled?: unknown } | null)?.enabled === true;
}
