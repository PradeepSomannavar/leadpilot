/** Qual modelo o primeiro agente da organização vai usar. */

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

/**
 * O agente do CRM opera por FERRAMENTAS (criar lead, mover card). Modelo sem
 * tool calling não dá erro:
 */
function serve(m: ModeloDoCatalogo): boolean {
  return m.supports_tools === true && !ehVarianteEmLote(m.model_id);
}

/** Soma dos preços conhecidos; ausente conta como caro para ir ao fim da fila. */
function custo(m: ModeloDoCatalogo): number {
  const entrada = m.input_price_per_million_cents;
  const saida = m.output_price_per_million_cents;
  if (typeof entrada !== "number" || typeof saida !== "number") return Number.MAX_SAFE_INTEGER;
  return entrada + saida;
}

/**
 * Preço zero não é "barato": é o degrau gratuito do agregador, com limite de
 * requisições agressivo e disponibilidade que muda sem aviso.
 */
function ehGratuito(m: ModeloDoCatalogo): boolean {
  return custo(m) === 0;
}

export function escolherModeloDoProvedor(
  modelos: ReadonlyArray<ModeloDoCatalogo>,
): EscolhaDeModelo {
  if (modelos.length === 0) return { escolhido: false, motivo: "catalogo_vazio" };

  // 1) O curado vence sempre — é uma escolha que alguém fez de propósito, e ela
  //    não deve ser reavaliada por preço.
  const curado = modelos.find((m) => m.is_default_for_provider === true && serve(m));
  if (curado) return { escolhido: true, modelId: curado.model_id, origem: "curado" };

  // 2) Sem curado: o mais barato ENTRE OS QUE SERVEM. Barato é o apelo de quem
  // escolhe um provedor agregador, e o dono troca depois se quiser — o que …
  const candidatos = modelos.filter(serve);
  if (candidatos.length === 0) return { escolhido: false, motivo: "nenhum_com_ferramentas" };

  // Entre os que servem, os PAGOS primeiro. O degrau gratuito só entra se não
  // houver nenhum pago — melhor um modelo com limite do que nenhum funcionário.
  const pagos = candidatos.filter((m) => !ehGratuito(m));
  const fila = pagos.length > 0 ? pagos : candidatos;

  const melhor = [...fila].sort((a, b) => {
    const d = custo(a) - custo(b);
    // Desempate por nome: sem isto, duas execuções com o mesmo catálogo
    // poderiam publicar modelos diferentes, e "por que mudou?" não teria …
    return d !== 0 ? d : a.model_id.localeCompare(b.model_id);
  })[0]!;

  return { escolhido: true, modelId: melhor.model_id, origem: "automatico" };
}

/** A mesma régua, lida do catálogo (`ai_models`) de um provedor. */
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
    // O `null` já é a informação: todo chamador registra a leitura que falhou.
    return null;
  }
}
