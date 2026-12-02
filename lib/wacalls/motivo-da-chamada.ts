const REASONS: Record<string, string> = {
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

export function motivoDaChamadaEmPortugues(reason: string | null | undefined): string {
  const raw = (reason ?? '').trim();
  if (!raw) return REASONS['unknown']!;
  const known = REASONS[raw.toLowerCase()];
  if (known) return known;
  return `The call ended for a reason we don't know how to translate yet (${raw}).`;
}
