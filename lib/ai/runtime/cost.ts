/** Cost computation for ai_agent_runs (S-13.08). */
import { createAdminClient } from "@/lib/supabase/admin";
import { logger } from "@/lib/logger";
import { multiplicadorDoDegrau } from "@/lib/ai/custo-escalonado";
import { normalizarModeloId } from "@/lib/ai/modelo-id";

// A normalização do id mudou de arquivo (o degrau do Haiku 5.5 a usa e não pode
// importar de quem o importa — #4123), mas continua saindo daqui:
export { normalizarModeloId };

interface ModelPricingRow {
  provider: string;
  model_id: string;
  input_price_per_million_cents: number | null;
  output_price_per_million_cents: number | null;
}

const TTL_MS = 5 * 60 * 1000;
let cache: Map<string, ModelPricingRow> | null = null;
let cacheAt = 0;

function key(provider: string, modelId: string): string {
  return `${provider}:${modelId}`;
}

async function loadPricing(): Promise<Map<string, ModelPricingRow>> {
  const now = Date.now();
  if (cache && now - cacheAt < TTL_MS) return cache;
  const admin = createAdminClient();
  const { data, error } = await admin
    .from("ai_models")
    .select("provider, model_id, input_price_per_million_cents, output_price_per_million_cents");
  if (error) {
    return cache ?? new Map();
  }
  const map = new Map<string, ModelPricingRow>();
  for (const row of (data ?? []) as ModelPricingRow[]) {
    map.set(key(row.provider, row.model_id), row);
  }
  cache = map;
  cacheAt = now;
  return map;
}

export interface ComputeCostInput {
  provider: string;
  model: string;
  inputTokens?: number;
  outputTokens?: number;
}

function acharLinha(
  pricing: Map<string, ModelPricingRow>,
  input: ComputeCostInput,
): ModelPricingRow | undefined {
  const candidatos = normalizarModeloId(input.model);

  // 0) Variante gratuita (`<m>:free`) só casa a PRÓPRIA linha.
  if (input.model.split(":").slice(1).includes("free")) {
    return pricing.get(key(input.provider, candidatos[0] ?? ""));
  }

  // 1) id exato sob o provider do chamador.
  for (const c of candidatos) {
    const achado = pricing.get(key(input.provider, c));
    if (achado) return achado;
  }

  // 2) Fallback pelo id, independente do provider: o mesmo
  // `anthropic/claude-haiku-4-5` servido pela OpenRouter e pela Requesty …
  const alvo = candidatos[candidatos.length - 1];
  for (const linha of pricing.values()) {
    const base = linha.model_id.includes("/")
      ? linha.model_id.slice(linha.model_id.indexOf("/") + 1)
      : linha.model_id;
    if (base.replace(/\./g, "-") === alvo) return linha;
  }
  return undefined;
}

const modelosSemPrecoAvisados = new Set<string>();

/** Avisa UMA vez por (provider, modelo) — a falha não pode ser silenciosa. */
function avisarSemPreco(provider: string, modelo: string): void {
  const chave = `${provider}:${modelo}`;
  if (modelosSemPrecoAvisados.has(chave)) return;
  modelosSemPrecoAvisados.add(chave);
  logger.warn("custo_de_ia_modelo_sem_preco", { provider, modelo });
}

/**
 * Returns cost in cents (fracionado), or `null` when the model has no known
 * price — nunca 0. Unknown é diferente de free:
 */
export async function computeCostCents(input: ComputeCostInput): Promise<number | null> {
  const pricing = await loadPricing();
  const row = acharLinha(pricing, input);
  if (!row) {
    avisarSemPreco(input.provider, input.model);
    return null;
  }
  // Catálogo que conhece o modelo mas não tem preço (as duas taxas null, ex.
  // linha aberta pela OpenRouter com `pricing:
  if (row.input_price_per_million_cents == null && row.output_price_per_million_cents == null) {
    avisarSemPreco(input.provider, row.model_id);
    return null;
  }
  const inputRate = Number(row.input_price_per_million_cents ?? 0);
  const outputRate = Number(row.output_price_per_million_cents ?? 0);
  const cents =
    ((input.inputTokens ?? 0) * inputRate) / 1_000_000 +
    ((input.outputTokens ?? 0) * outputRate) / 1_000_000;
  // Degrau do Haiku 5.5 (#4123): acima de 100 mil tokens de entrada a chamada
  // inteira custa 5×.
  return cents * multiplicadorDoDegrau(input.model, input.inputTokens);
}

/** Test-only: drop the in-memory pricing cache. */
export function _resetRuntimeCostCacheForTests(): void {
  cache = null;
  cacheAt = 0;
}