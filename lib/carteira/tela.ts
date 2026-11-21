/** A TELA DA CARTEIRA — o motor (#2667) virado em estado de interface (#2591). */

/** O que o servidor devolve para a tela da carteira de um contato. */
export interface CarteiraDaTela {
  /** O id gravado em `contacts.carteira_user_id`, qualificado ou não. */
  dono_user_id: string | null;
  /** O vínculo de hoje conta? (membro ativo da org, papel `agent`/`manager`/`admin`.) */
  qualificado: boolean;
  /**
   * O servidor aceitaria uma troca de carteira FEITA POR MIM neste contato?
   * (#3746)
   */
  pode_alterar?: boolean;
}

/** Os quatro estados da tela — o resto da UI decide o texto a partir deles. */
export type EstadoDaCarteira = "sem_carteira" | "dono_inativo" | "mesmo_dono" | "outro_dono";

/** O estado da tela da carteira para um contato, dado quem atende. */
export function estadoDaCarteira(
  carteira: CarteiraDaTela,
  quemAtendeId: string | null | undefined,
): EstadoDaCarteira {
  if (!carteira.dono_user_id) return "sem_carteira";
  if (!carteira.qualificado) return "dono_inativo";
  if (quemAtendeId && carteira.dono_user_id === quemAtendeId) return "mesmo_dono";
  return "outro_dono";
}

/** A faixa em cima do chat aparece SÓ quando o dono é outra pessoa (regra 2). */
export function faixaDaCarteiraAparece(estado: EstadoDaCarteira): boolean {
  return estado === "outro_dono";
}
