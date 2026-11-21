/** O motivo do fim de uma chamada, em linguagem de gente. */
const MOTIVOS: Record<string, string> = {
  user_ended: 'The caller hung up before anyone answered.',
  declined: 'The call was declined.',
  rejected: 'The call was declined.',
  timeout: 'The phone rang and nobody answered.',
  busy: 'The line was busy.',
  cancelled: 'The call was canceled.',
  canceled: 'The call was canceled.',
  failed: 'The call failed before connecting.',
  do_not_disturb: 'The device was in "do not disturb" mode.',
  unknown: 'The call ended without WhatsApp reporting the reason.',
};

/** Frase em português para o `end_reason` cru do upstream. */
export function motivoDaChamadaEmPortugues(motivo: string | null | undefined): string {
  const cru = (motivo ?? '').trim();
  if (!cru) return MOTIVOS['unknown']!;
  const conhecido = MOTIVOS[cru.toLowerCase()];
  if (conhecido) return conhecido;
  return `The call ended for a reason we don't know how to translate yet (${cru}).`;
}
