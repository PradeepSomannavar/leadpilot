


export interface ModeloDaOpenRouter {
  id: string;
  name?: string | null;
  description?: string | null;
  context_length?: number | null;
  architecture?: {
    input_modalities?: string[] | null;
  } | null;
  pricing?: {
    prompt?: string | null;
    completion?: string | null;
  } | null;
  supported_parameters?: string[] | null;
}


export interface LinhaDeCatalogo {
  provider: string;
  model_id: string;
  display_name: string;
  description: string | null;
  context_window: number | null;
  input_price_per_million_cents: number | null;
  output_price_per_million_cents: number | null;
  supports_tools: boolean;
  supports_vision: boolean;
  source: string;
}

export const FONTE_OPENROUTER = "openrouter";


export function precoParaCentavosPorMilhao(value: string | null | undefined): number | null {
  if (value === null || value === undefined || value.trim() === "") return null;
  const dollarsPerToken = Number(value);
  if (!Number.isFinite(dollarsPerToken) || dollarsPerToken < 0) return null;


  if (dollarsPerToken === 0) return 0;
  return Math.ceil(dollarsPerToken * 1_000_000 * 100);
}


export function traduzirModelo(m: ModeloDaOpenRouter): LinhaDeCatalogo | null {
  const id = (m.id ?? "").trim();
  if (id === "") return null;

  const parameters = m.supported_parameters ?? [];
  const modalities = m.architecture?.input_modalities ?? [];

  return {
    provider: FONTE_OPENROUTER,
    model_id: id,


    display_name: (m.name ?? "").trim() || id,
    description: firstPhrase(m.description),
    context_window: Number.isFinite(m.context_length) ? (m.context_length as number) : null,
    input_price_per_million_cents: precoParaCentavosPorMilhao(m.pricing?.prompt),
    output_price_per_million_cents: precoParaCentavosPorMilhao(m.pricing?.completion),
    supports_tools: parameters.includes("tools"),
    supports_vision: modalities.includes("image"),
    source: FONTE_OPENROUTER,
  };
}


export function traduzirCatalogo(models: readonly ModeloDaOpenRouter[]): LinhaDeCatalogo[] {
  const byId = new Map<string, LinhaDeCatalogo>();
  for (const m of models) {
    const row = traduzirModelo(m);
    if (row === null) continue;
    byId.set(row.model_id, row);
  }
  return [...byId.values()];
}


function firstPhrase(text: string | null | undefined): string | null {
  if (!text) return null;
  const cleaned = text
    .replace(/\[([^\]]+)\]\([^)]+\)/g, "$1") // link markdown → só o texto
    .replace(/\s+/g, " ")
    .trim();
  if (cleaned === "") return null;
  const cutoff = cleaned.slice(0, 300);
  const end = cutoff.search(/\.\s|$/);
  return (end > 0 ? cutoff.slice(0, end + 1) : cutoff).trim();
}
