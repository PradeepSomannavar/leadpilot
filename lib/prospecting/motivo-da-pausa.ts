
export const MOTIVO_DA_PAUSA_EM_TEXTO: Readonly<Record<string, string>> = {
  fora_da_lista_de_teste:
    "This number is in test mode: the AI only talks to numbers on the test list. To open support to the public, go to Connections, tap \"Set up AI access\" on the number's card and choose \"Open support to the public\".",
};

export function mensagemDaRecusaDoCanal(reason: string): string {
  return (
    MOTIVO_DA_PAUSA_EM_TEXTO[reason] ?? `The channel doesn't allow this outreach yet: ${reason}.`
  );
}
