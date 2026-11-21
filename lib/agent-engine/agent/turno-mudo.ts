/** TURNO MUDO — o turno de resposta que terminou sem mensagem ao cliente. */
export const CORRECAO_DO_TURNO_MUDO =
  "This turn ended WITHOUT any message to the customer: text written outside send_message doesn't reach them. If you have something to say to the customer (reply, question, summary of the request), call send_message now, in the conversation's language, with the final text. If you decided on purpose not to reply, finish without calling anything. If the teaching error in this dialogue is about the CALENDAR (you claimed a confirmed time without a tool) and the customer is changing an appointment already booked: find it with crm_list_appointments using ONLY the contact_id — without `dia`, because the day you guess returns an empty list and you won't find the appointment — and MOVE the same appointment with crm_reschedule_appointment. Never use crm_book_appointment or crm_find_and_book_appointment to reschedule: they create a SECOND appointment and leave the old one in place. Only after the calendar has actually changed (the response brought \"remarcado: true\"), send the confirmation via send_message with the real result; if the calendar didn't change, let them know via send_message instead of confirming.";

/**
 * Teto de passos da correção. Folgado, não arbitrário: com 3 a correção do teste 10
 * (2026-10-26, job 5ca40cb3) gastou os três em ferramentas de agenda e parou antes do …
 */
export const PASSOS_DA_CORRECAO = 6;

export function turnoMudoPedeCorrecao(t: {
  /**
   * `send_message`/`send_template` chamados (vetados inclusive). Informativo —
   * NÃO gateia:
   */
  tentativasDeEnvio: number;
  /**
   * A cadeia vetou um envio com um código que manda PARAR (stop/LGPD —
   * `VETOS_IRREVOGAVEIS`).
   */
  vetoIrrevogavel: boolean;
  enviadas: number;
  turnoDescartado: boolean;
  passouParaAEquipe: boolean;
  capDeEnvio: boolean;
}): boolean {
  return (
    t.enviadas === 0 &&
    !t.vetoIrrevogavel &&
    !t.turnoDescartado &&
    !t.passouParaAEquipe &&
    !t.capDeEnvio
  );
}
