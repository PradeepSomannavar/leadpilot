export function passingFixtureAction(): { type: string; status: string; detail: unknown } {
  const motivoKnown = { type: "fixture", status: "skipped", detail: { reason: "no_phone" } };
  const outcomeWithPhrase = {
    type: "fixture",
    status: "postponed",
    detail: { explicacao: "A frase já vem pronta de quem montou o desfecho." },
  };
  return motivoKnown.type === outcomeWithPhrase.type ? motivoKnown : motivoKnown;
}
