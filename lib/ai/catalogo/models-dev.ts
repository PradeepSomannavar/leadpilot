import { z } from "zod";

import type { createAdminClient } from "@/lib/supabase/admin";

import type { LinhaDeCatalogo } from "./openrouter";

export const FONTE_MODELS_DEV = "models.dev";

const model = z.object({
  id: z.string().regex(/^[a-zA-Z0-9._-]+$/),
  name: z.string().trim().min(1),
  description: z.string().optional(),
  tool_call: z.boolean(),
  type: z.string().optional(),
  status: z.string().optional(),
  modalities: z.object({ input: z.array(z.string()), output: z.array(z.string()) }),
  limit: z.object({ context: z.number().int().nonnegative().optional() }),
  cost: z
    .object({
      input: z.number().nonnegative().optional(),
      output: z.number().nonnegative().optional(),
    })
    .optional(),
});
const provider = z.object({ models: z.record(z.string(), model) });
const catalog = z.object({ openai: provider, anthropic: provider });


export function traduzirCatalogoNativo(response: unknown): LinhaDeCatalogo[] {
  const validated = catalog.parse(response);
  return Object.entries(validated).flatMap(([provider, data]) =>
    Object.entries(data.models).flatMap(([id, m]): LinhaDeCatalogo[] => {
      if (id !== m.id) throw new Error("catalogo_nativo_id_divergente");
      if (
        m.status === "deprecated" ||
        (m.type !== undefined && m.type !== "chat") ||
        !m.tool_call ||
        !m.modalities.input.includes("text") ||
        !m.modalities.output.includes("text")
      )
        return [];
      return [
        {
          provider,
          model_id: m.id,
          display_name: m.name,
          description: m.description?.slice(0, 300) ?? null,
          context_window: m.limit.context || null,
          input_price_per_million_cents:
            m.cost?.input === undefined ? null : Math.ceil(m.cost.input * 100),
          output_price_per_million_cents:
            m.cost?.output === undefined ? null : Math.ceil(m.cost.output * 100),
          supports_tools: m.tool_call,
          supports_vision: m.modalities.input.includes("image"),
          source: FONTE_MODELS_DEV,
        },
      ];
    }),
  );
}


export async function sincronizarModelosNativos(
  admin: ReturnType<typeof createAdminClient>,
  searchFor: () => Promise<unknown> = fetchNativeCatalog,
) {
  const rows = traduzirCatalogoNativo(await searchFor());
  if (
    !["openai", "anthropic"].every((provider) =>
      rows.some((row) => row.provider === provider),
    )
  ) {
    throw new Error("catalogo_nativo_vazio");
  }
  const now = new Date().toISOString();
  const { data, error } = await admin
    .from("ai_models")
    .upsert(
      rows.map((row) => ({ ...row, synced_at: now })),
      { onConflict: "provider,model_id", ignoreDuplicates: true },
    )
    .select("provider,model_id");
  if (error) throw new Error(`catalogo_nativo_gravacao_falhou: ${error.message}`);
  return { fonte: FONTE_MODELS_DEV, recebidos: rows.length, gravados: data?.length ?? 0 };
}

async function fetchNativeCatalog(): Promise<unknown> {
  const response = await fetch("https://models.dev/api.json", {
    headers: { accept: "application/json" },
    cache: "no-store",
    signal: AbortSignal.timeout(20_000),
  });
  if (!response.ok) throw new Error(`catalogo_nativo_status_${response.status}`);
  return response.json();
}
