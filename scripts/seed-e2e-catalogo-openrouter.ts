

import { createClient } from "@supabase/supabase-js";

import { anunciarDestino, credenciaisSupabaseDeTeste } from "./lib/env-de-teste";

const credentials = credenciaisSupabaseDeTeste();
anunciarDestino("seed-e2e-catalogo-openrouter", credentials);

const admin = createClient(credentials.url, credentials.serviceRole, {
  auth: { persistSession: false },
});





const NAMED = [
  {
    model_id: "meta-llama/llama-3.3-70b-instruct",
    display_name: "Llama 3.3 70B Instruct",
    supports_tools: true,
    input_price_per_million_cents: 10,
    output_price_per_million_cents: 25,
  },


  {
    model_id: "openrouter/auto-sem-ferramentas",
    display_name: "Roteamento automático (sem ferramentas)",
    supports_tools: false,
    input_price_per_million_cents: 5,
    output_price_per_million_cents: 15,
  },
];





const MANUFACTURERS = ["mistralai", "qwen", "deepseek", "cohere", "nousresearch", "microsoft"];
const synthetic = MANUFACTURERS.flatMap((fab) =>
  Array.from({ length: 10 }, (_, i) => ({
    model_id: `${fab}/modelo-de-teste-${i + 1}`,
    display_name: `${fab} modelo de teste ${i + 1}`,
    supports_tools: i % 3 !== 0,
    input_price_per_million_cents: 10 + i,
    output_price_per_million_cents: 40 + i,
  })),
);

async function main(): Promise<void> {
  const rows = [...NAMED, ...synthetic].map((m) => ({
    provider: "openrouter",
    model_id: m.model_id,
    display_name: m.display_name,
    supports_tools: m.supports_tools,
    input_price_per_million_cents: m.input_price_per_million_cents,
    output_price_per_million_cents: m.output_price_per_million_cents,
    metadata: { source: "sync", seed: "e2e" },
  }));

  const { error } = await admin
    .from("ai_models")
    .upsert(rows, { onConflict: "provider,model_id", ignoreDuplicates: true });
  if (error) {
    console.error("[seed-catalogo-openrouter] falhou:", error.message);
    process.exit(1);
  }

  const { count } = await admin
    .from("ai_models")
    .select("*", { count: "exact", head: true })
    .eq("provider", "openrouter");


  console.log(`[seed-catalogo-openrouter] ai_models(openrouter) = ${count ?? "?"}`);
  if ((count ?? 0) <= 50) {
    console.error("[seed-catalogo-openrouter] menos de 51 modelos — a spec F3 vai reprovar por fixture");
    process.exit(1);
  }
}

void main();
