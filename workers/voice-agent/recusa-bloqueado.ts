/** workers/voice-agent/recusa-bloqueado.ts */

/** O `end_reason` gravado na linha recusada — campo sem CHECK de propósito, sem migration. */
export const END_REASON_CONTACT_BLOCKED = "contact_blocked";

/** O `end_reason` da recusada de pessoal — motivo próprio, nunca `opt_out` nem o de bloqueio. */
export const END_REASON_CONTACT_PERSONAL = "contato_pessoal";

/** Decide se a chamada de entrada deve ser recusada pelo bloqueio do contato. */
export function deveRecusarChamada(isBlocked: boolean | null | undefined): boolean {
  return isBlocked === true;
}

/**
 * Decide se a chamada de entrada deve ser recusada por contato pessoal
 * (spec 21, etapa 14 — critério 11): o mesmo tratamento do bloqueado.
 */
export function deveRecusarChamadaPessoal(isPersonal: boolean | null | undefined): boolean {
  return isPersonal === true;
}
