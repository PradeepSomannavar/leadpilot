


export interface CarteiraDaTela {

  dono_user_id: string | null;

  qualificado: boolean;

  pode_alterar?: boolean;
}


export type EstadoDaCarteira = "sem_carteira" | "dono_inativo" | "mesmo_dono" | "outro_dono";


export function estadoDaCarteira(
  portfolio: CarteiraDaTela,
  whoServesId: string | null | undefined,
): EstadoDaCarteira {
  if (!portfolio.dono_user_id) return "sem_carteira";
  if (!portfolio.qualificado) return "dono_inativo";
  if (whoServesId && portfolio.dono_user_id === whoServesId) return "mesmo_dono";
  return "outro_dono";
}


export function faixaDaCarteiraAparece(state: EstadoDaCarteira): boolean {
  return state === "outro_dono";
}
