

import type { SupabaseClient } from "@supabase/supabase-js";

import { ehVarianteEmLote } from "@/lib/ai/catalogo/variante-em-lote";

export interface ModeloDoCatalogo {
  model_id: string;
  is_default_for_provider?: boolean | null;
  supports_tools?: boolean | null;
  input_price_per_million_cents?: number | null;
  output_price_per_million_cents?: number | null;
}

export type EscolhaDeModelo =
  | { escolhido: true; modelId: string; origem: "curado" | "automatico" }
  | { escolhido: false; motivo: "catalogo_vazio" | "nenhum_com_ferramentas" };


function serve(m: ModeloDoCatalogo): boolean {
  return m.supports_tools === true && !ehVarianteEmLote(m.model_id);
}


function cost(m: ModeloDoCatalogo): number {
  const input = m.input_price_per_million_cents;
  const output = m.output_price_per_million_cents;
  if (typeof input !== "number" || typeof output !== "number") return Number.MAX_SAFE_INTEGER;
  return input + output;
}


function isFree(m: ModeloDoCatalogo): boolean {
  return cost(m) === 0;
}

export function escolherModeloDoProvedor(
  models: ReadonlyArray<ModeloDoCatalogo>,
): EscolhaDeModelo {
  if (models.length === 0) return { escolhido: false, motivo: "catalogo_vazio" };



  const curated = models.find((m) => m.is_default_for_provider === true && serve(m));
  if (curated) return { escolhido: true, modelId: curated.model_id, origem: "curado" };



  const candidateItems = models.filter(serve);
  if (candidateItems.length === 0) return { escolhido: false, motivo: "nenhum_com_ferramentas" };



  const paid = candidateItems.filter((m) => !isFree(m));
  const queue = paid.length > 0 ? paid : candidateItems;

  const best = [...queue].sort((a, b) => {
    const d = cost(a) - cost(b);


    return d !== 0 ? d : a.model_id.localeCompare(b.model_id);
  })[0]!;

  return { escolhido: true, modelId: best.model_id, origem: "automatico" };
}


export async function escolherModeloNoCatalogo(
  admin: SupabaseClient,
  provider: string,
): Promise<EscolhaDeModelo | null> {
  try {
    const { data, error } = await admin
      .from("ai_models")
      .select(
        "model_id, is_default_for_provider, supports_tools, input_price_per_million_cents, output_price_per_million_cents",
      )
      .eq("provider", provider)
      .is("deprecated_at", null);
    if (error) return null;
    return escolherModeloDoProvedor((data ?? []) as ModeloDoCatalogo[]);
  } catch {

    return null;
  }
}
