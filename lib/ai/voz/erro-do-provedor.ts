
export class ErroDoProvedorDeVoz extends Error {
  constructor(
    public readonly status: number,
    public readonly mensagemDoProvedor: string | null,
  ) {
    super(`synthesis_${status}`);
    this.name = "ErroDoProvedorDeVoz";
  }
}
