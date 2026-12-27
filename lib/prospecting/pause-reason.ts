
export const PAUSE_REASON_TEXT: Readonly<Record<string, string>> = {
  fora_da_lista_de_teste:
    "This number is in test mode: the AI only talks to numbers on the test list. To open support to the public, go to Connections, tap \"Set up AI access\" on the number's card and choose \"Open support to the public\".",
};

export function channelRejectionMessage(reason: string): string {
  return (
    PAUSE_REASON_TEXT[reason] ?? `The channel doesn't allow this outreach yet: ${reason}.`
  );
}
