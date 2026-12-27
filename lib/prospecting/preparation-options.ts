export interface PreparationOptions {
  avaliarSite: boolean;
  gerarPrevia: boolean;
}

export function preparationOptions(search: unknown): PreparationOptions {
  const s = search && typeof search === "object" ? (search as Record<string, unknown>) : {};
  const evaluateSite = s.avaliar_site !== false;
  return { avaliarSite: evaluateSite, gerarPrevia: evaluateSite && s.gerar_previa === true };
}
