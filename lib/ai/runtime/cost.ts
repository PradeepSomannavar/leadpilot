/** Cost computation for ai_agent_runs (S-13.08). */
import { createAdminClient } from "@/lib/supabase/admin";
import { logger } from "@/lib/logger";
import { multiplicadorDoDegrau } from "@/lib/ai/custo-escalonado";
import { normalizarModeloId } from "@/lib/ai/modelo-id";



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

function findRow(
  pricing: Map<string, ModelPricingRow>,
  input: ComputeCostInput,
): ModelPricingRow | undefined {
  const candidateItems = normalizarModeloId(input.model);


  if (input.model.split(":").slice(1).includes("free")) {
    return pricing.get(key(input.provider, candidateItems[0] ?? ""));
  }


  for (const c of candidateItems) {
    const finding = pricing.get(key(input.provider, c));
    if (finding) return finding;
  }



  const target = candidateItems[candidateItems.length - 1];
  for (const row of pricing.values()) {
    const base = row.model_id.includes("/")
      ? row.model_id.slice(row.model_id.indexOf("/") + 1)
      : row.model_id;
    if (base.replace(/\./g, "-") === target) return row;
  }
  return undefined;
}

const warnedUnpricedModels = new Set<string>();


function warnWithoutPrice(provider: string, model: string): void {
  const keyLocal = `${provider}:${model}`;
  if (warnedUnpricedModels.has(keyLocal)) return;
  warnedUnpricedModels.add(keyLocal);
  logger.warn("custo_de_ia_modelo_sem_preco", { provider, modelo: model });
}


export async function computeCostCents(input: ComputeCostInput): Promise<number | null> {
  const pricing = await loadPricing();
  const row = findRow(pricing, input);
  if (!row) {
    warnWithoutPrice(input.provider, input.model);
    return null;
  }


  if (row.input_price_per_million_cents == null && row.output_price_per_million_cents == null) {
    warnWithoutPrice(input.provider, row.model_id);
    return null;
  }
  const inputRate = Number(row.input_price_per_million_cents ?? 0);
  const outputRate = Number(row.output_price_per_million_cents ?? 0);
  const cents =
    ((input.inputTokens ?? 0) * inputRate) / 1_000_000 +
    ((input.outputTokens ?? 0) * outputRate) / 1_000_000;


  return cents * multiplicadorDoDegrau(input.model, input.inputTokens);
}

/** Test-only: drop the in-memory pricing cache. */
export function _resetRuntimeCostCacheForTests(): void {
  cache = null;
  cacheAt = 0;
}