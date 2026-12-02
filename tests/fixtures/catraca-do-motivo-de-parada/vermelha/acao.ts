export function acaoDaFixtureVermelha(): { type: string; status: string; detail: unknown } {
  const motivoNewInDetalhe = {
    type: "fixture",
    status: "skipped",
    detail: { reason: "motivo_novo_sem_frase" },
  };
  const motivoNewWithoutDetalhe = { type: "fixture", status: "failed", error: "outro_motivo_sem_frase" };
  return motivoNewInDetalhe.type === motivoNewWithoutDetalhe.type
    ? motivoNewInDetalhe
    : motivoNewInDetalhe;
}
