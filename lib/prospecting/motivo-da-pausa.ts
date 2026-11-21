/** O MOTIVO DA PAUSA DA PROSPECÇÃO EM PORTUGUÊS DE GENTE (#4170). */

/** Motivo do gate → frase que o operador lê. */
export const MOTIVO_DA_PAUSA_EM_TEXTO: Readonly<Record<string, string>> = {
  fora_da_lista_de_teste:
    "This number is in test mode: the AI only talks to numbers on the test list. To open support to the public, go to Connections, tap \"Set up AI access\" on the number's card and choose \"Open support to the public\".",
};

/** A mensagem da pausa da Prospecção para um motivo do preflight. */
export function mensagemDaRecusaDoCanal(motivo: string): string {
  return (
    MOTIVO_DA_PAUSA_EM_TEXTO[motivo] ?? `The channel doesn't allow this outreach yet: ${motivo}.`
  );
}
