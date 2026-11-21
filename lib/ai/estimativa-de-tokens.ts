/** A régua de tokens do motor, num módulo FOLHA (sem import nenhum). */
export const CHARS_PER_TOKEN = 3.5;

export function countPayloadTokens(serialized: string): number {
  return Math.ceil(serialized.length / CHARS_PER_TOKEN);
}
