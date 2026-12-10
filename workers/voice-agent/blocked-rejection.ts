/** workers/voice-agent/blocked-rejection.ts */


export const END_REASON_CONTACT_BLOCKED = "contact_blocked";


export const END_REASON_CONTACT_PERSONAL = "contato_pessoal";


export function shouldRejectCall(isBlocked: boolean | null | undefined): boolean {
  return isBlocked === true;
}





export function shouldRejectPersonalCall(isPersonal: boolean | null | undefined): boolean {
  return isPersonal === true;
}
