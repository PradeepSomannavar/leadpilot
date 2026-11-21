export function acaoDaFixtureVermelha(): { type: string; status: string; detail: unknown } {
  const motivoNovoNoDetalhe = {
    type: "fixture",
    status: "skipped",
    detail: { reason: "motivo_novo_sem_frase" },
  };
  const motivoNovoSemDetalhe = { type: "fixture", status: "failed", error: "outro_motivo_sem_frase" };
  return motivoNovoNoDetalhe.type === motivoNovoSemDetalhe.type
    ? motivoNovoNoDetalhe
    : motivoNovoNoDetalhe;
}
