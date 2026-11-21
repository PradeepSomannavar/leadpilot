/** O CATÁLOGO DA OPENROUTER, TRADUZIDO PARA O QUE O SISTEMA SABE GUARDAR. */

/** O recorte da resposta da OpenRouter que este módulo consome. */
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

/** Uma linha pronta para o upsert em `ai_models`. */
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

/** Dólares por token → centavos por milhão de tokens, arredondando para CIMA. */
export function precoParaCentavosPorMilhao(valor: string | null | undefined): number | null {
  if (valor === null || valor === undefined || valor.trim() === "") return null;
  const dolaresPorToken = Number(valor);
  if (!Number.isFinite(dolaresPorToken) || dolaresPorToken < 0) return null;
  // Modelo gratuito é 0 de verdade e precisa continuar sendo 0 — distinto de
  // desconhecido, que é null.
  if (dolaresPorToken === 0) return 0;
  return Math.ceil(dolaresPorToken * 1_000_000 * 100);
}

/** Traduz UM modelo. `null` quando a entrada não é utilizável. */
export function traduzirModelo(m: ModeloDaOpenRouter): LinhaDeCatalogo | null {
  const id = (m.id ?? "").trim();
  if (id === "") return null;

  const parametros = m.supported_parameters ?? [];
  const modalidades = m.architecture?.input_modalities ?? [];

  return {
    provider: FONTE_OPENROUTER,
    model_id: id,
    // O nome de exibição cai para o id quando falta: uma linha sem rótulo
    // apareceria em branco na tela, e o operador não saberia o que escolheu.
    display_name: (m.name ?? "").trim() || id,
    description: primeiraFrase(m.description),
    context_window: Number.isFinite(m.context_length) ? (m.context_length as number) : null,
    input_price_per_million_cents: precoParaCentavosPorMilhao(m.pricing?.prompt),
    output_price_per_million_cents: precoParaCentavosPorMilhao(m.pricing?.completion),
    supports_tools: parametros.includes("tools"),
    supports_vision: modalidades.includes("image"),
    source: FONTE_OPENROUTER,
  };
}

/**
 * Traduz o catálogo inteiro, descartando o que não dá para usar e removendo
 * duplicata de id (a origem já mandou o mesmo id duas vezes no passado, e o …
 */
export function traduzirCatalogo(modelos: readonly ModeloDaOpenRouter[]): LinhaDeCatalogo[] {
  const porId = new Map<string, LinhaDeCatalogo>();
  for (const m of modelos) {
    const linha = traduzirModelo(m);
    if (linha === null) continue;
    porId.set(linha.model_id, linha);
  }
  return [...porId.values()];
}

/**
 * A descrição da OpenRouter é longa e vem com markdown e links. A tela mostra
 * uma linha; guardar o texto inteiro só engorda a resposta da API do painel.
 */
function primeiraFrase(texto: string | null | undefined): string | null {
  if (!texto) return null;
  const limpo = texto
    .replace(/\[([^\]]+)\]\([^)]+\)/g, "$1") // link markdown → só o texto
    .replace(/\s+/g, " ")
    .trim();
  if (limpo === "") return null;
  const corte = limpo.slice(0, 300);
  const fim = corte.search(/\.\s|$/);
  return (fim > 0 ? corte.slice(0, fim + 1) : corte).trim();
}
