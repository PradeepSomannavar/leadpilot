/** ERROS DAS RECEITAS — o que a receita recusa e por quê. */

/** O agente pediu um filtro que a instância não consegue aplicar. */
export class ErroDeFiltroDesconhecido extends Error {
  /** A chave que o agente pediu e que a instância não filtra. */
  readonly chave: string;

  constructor(chave: string, mensagem: string) {
    super(mensagem);
    this.name = "ErroDeFiltroDesconhecido";
    this.chave = chave;
  }
}
