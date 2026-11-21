/**
 * Os DOIS INTERRUPTORES do preparo automático, escolhidos na hora da busca
 * (guardados em `prospecting_campaigns.search`, que já é jsonb — sem migration):
 */
export interface OpcoesDoPreparo {
  avaliarSite: boolean;
  gerarPrevia: boolean;
}

export function opcoesDoPreparo(search: unknown): OpcoesDoPreparo {
  const s = search && typeof search === "object" ? (search as Record<string, unknown>) : {};
  const avaliarSite = s.avaliar_site !== false;
  return { avaliarSite, gerarPrevia: avaliarSite && s.gerar_previa === true };
}
