/** Cost computation for AI invocations. */

import { promotionalCostCents } from "@/lib/agent-engine/edge/llm/pricing";
import { createAdminClient } from "@/lib/supabase/admin";
import { multiplicadorDoDegrau } from "@/lib/ai/custo-escalonado";

interface PricingRow {
  model: string;
  prompt_cents_per_million_tokens: string | number | null;
  completion_cents_per_million_tokens: string | number | null;
  embedding_cents_per_million_tokens: string | number | null;
}

let _pricingCache: Map<string, PricingRow> | null = null;
let _pricingFetchedAt = 0;
const PRICING_TTL_MS = 5 * 60 * 1000; // 5 minutes — enough for hot reload + cheap if missed.

async function loadPricing(): Promise<Map<string, PricingRow>> {
  const now = Date.now();
  if (_pricingCache && now - _pricingFetchedAt < PRICING_TTL_MS) {
    return _pricingCache;
  }
  const admin = createAdminClient();
  const { data, error } = await admin
    .from("ai_pricing")
    .select(
      "model, prompt_cents_per_million_tokens, completion_cents_per_million_tokens, embedding_cents_per_million_tokens",
    )
    .is("superseded_at", null);

  if (error) {
    // Surface but don't crash — cost will be 0 and the row stays auditable.
    return _pricingCache ?? new Map();
  }

  const map = new Map<string, PricingRow>();
  for (const row of (data ?? []) as PricingRow[]) {
    map.set(row.model, row);
  }
  _pricingCache = map;
  _pricingFetchedAt = now;
  return map;
}

function toNumber(v: string | number | null | undefined): number {
  if (v === null || v === undefined) return 0;
  if (typeof v === "number") return v;
  const n = Number(v);
  return Number.isFinite(n) ? n : 0;
}

export interface ComputeCostInput {
  model: string;
  promptTokens?: number;
  completionTokens?: number;
  /** For embedding-only models, treat tokens as embedding tokens. */
  embeddingTokens?: number;

  em?: Date;
}


async function catalogPrice(
  model: string,
): Promise<{ prompt: number; completion: number } | null> {
  const admin = createAdminClient();

  const withoutPrefix = model.includes("/") ? model.slice(model.indexOf("/") + 1) : model;
  const { data } = await admin
    .from("ai_models")
    .select("model_id, input_price_per_million_cents, output_price_per_million_cents")
    .in("model_id", [model, withoutPrefix])
    .is("deprecated_at", null)
    .limit(2);

  const rows = (data ?? []) as Array<{
    model_id: string;
    input_price_per_million_cents: number | null;
    output_price_per_million_cents: number | null;
  }>;


  const row = rows.find((l) => l.model_id === model) ?? rows[0];
  if (!row) return null;


  if (row.input_price_per_million_cents == null && row.output_price_per_million_cents == null) {
    return null;
  }
  const prompt = toNumber(row.input_price_per_million_cents);
  const completion = toNumber(row.output_price_per_million_cents);
  return { prompt, completion };
}


export async function computeCost(input: ComputeCostInput): Promise<number | null> {


  const withTier = (cents: number) =>
    cents * multiplicadorDoDegrau(input.model, input.promptTokens);



  const byRollover = promotionalCostCents(
    input.model,
    {
      inputTokens: input.promptTokens ?? 0,
      outputTokens: input.completionTokens ?? 0,
    },
    input.em ?? new Date(),
  );
  if (byRollover !== null) return withTier(byRollover);

  const pricing = await loadPricing();
  const row = pricing.get(input.model);
  if (!row) {


    const fromCatalog = await catalogPrice(input.model);
    if (!fromCatalog) return null;
    const cents =
      ((input.promptTokens ?? 0) * fromCatalog.prompt) / 1_000_000 +
      ((input.completionTokens ?? 0) * fromCatalog.completion) / 1_000_000;
    return withTier(cents);
  }


  if (
    row.prompt_cents_per_million_tokens === null &&
    row.completion_cents_per_million_tokens === null &&
    row.embedding_cents_per_million_tokens === null
  ) {
    return null;
  }
  const promptRate = toNumber(row.prompt_cents_per_million_tokens);
  const completionRate = toNumber(row.completion_cents_per_million_tokens);
  const embeddingRate = toNumber(row.embedding_cents_per_million_tokens);

  const promptTokens = input.promptTokens ?? 0;
  const completionTokens = input.completionTokens ?? 0;
  const embeddingTokens = input.embeddingTokens ?? 0;

  const cents =
    (promptTokens * promptRate) / 1_000_000 +
    (completionTokens * completionRate) / 1_000_000 +
    (embeddingTokens * embeddingRate) / 1_000_000;

  return withTier(cents);
}

/** Test-only: drop the in-memory pricing cache. */
export function _resetPricingCacheForTests(): void {
  _pricingCache = null;
  _pricingFetchedAt = 0;
}
