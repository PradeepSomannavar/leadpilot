export function acaoDaFixtureVerde(): { type: string; status: string; detail: unknown } {
  const motivoConhecido = { type: "fixture", status: "skipped", detail: { reason: "no_phone" } };
  const desfechoComFrase = {
    type: "fixture",
    status: "postponed",
    detail: { explicacao: "A frase já vem pronta de quem montou o desfecho." },
  };
  return motivoConhecido.type === desfechoComFrase.type ? motivoConhecido : motivoConhecido;
}
