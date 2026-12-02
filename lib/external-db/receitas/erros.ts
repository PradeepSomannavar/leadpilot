


export class ErroDeFiltroDesconhecido extends Error {

  readonly chave: string;

  constructor(key: string, mensagem: string) {
    super(mensagem);
    this.name = "ErroDeFiltroDesconhecido";
    this.chave = key;
  }
}
