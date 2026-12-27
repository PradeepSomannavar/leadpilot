


export interface PortfolioView {

  dono_user_id: string | null;

  qualificado: boolean;

  pode_alterar?: boolean;
}


export type PortfolioState = "sem_carteira" | "dono_inativo" | "mesmo_dono" | "outro_dono";


export function portfolioState(
  portfolio: PortfolioView,
  whoServesId: string | null | undefined,
): PortfolioState {
  if (!portfolio.dono_user_id) return "sem_carteira";
  if (!portfolio.qualificado) return "dono_inativo";
  if (whoServesId && portfolio.dono_user_id === whoServesId) return "mesmo_dono";
  return "outro_dono";
}


export function isPortfolioBannerVisible(state: PortfolioState): boolean {
  return state === "outro_dono";
}
