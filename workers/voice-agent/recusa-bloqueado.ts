/** workers/voice-agent/recusa-bloqueado.ts */


export const END_REASON_CONTACT_BLOCKED = "contact_blocked";


export const END_REASON_CONTACT_PERSONAL = "contato_pessoal";


export function deveRecusarChamada(isBlocked: boolean | null | undefined): boolean {
  return isBlocked === true;
}





export function deveRecusarChamadaPessoal(isPersonal: boolean | null | undefined): boolean {
  return isPersonal === true;
}
