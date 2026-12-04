export interface OpcoesDoPreparo {
  avaliarSite: boolean;
  gerarPrevia: boolean;
}

export function opcoesDoPreparo(search: unknown): OpcoesDoPreparo {
  const s = search && typeof search === "object" ? (search as Record<string, unknown>) : {};
  const evaluateSite = s.avaliar_site !== false;
  return { avaliarSite: evaluateSite, gerarPrevia: evaluateSite && s.gerar_previa === true };
}
