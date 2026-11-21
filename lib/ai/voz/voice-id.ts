/** O FORMATO de um `voice_id` — e só o formato. */
export const PADRAO_VOICE_ID = /^[A-Za-z0-9_-]{8,64}$/;

/** O que impede este valor de ser um `voice_id` — `null` quando o formato serve. */
export type ProblemaDoVoiceId = "vazio" | "formato";

export function problemaNoVoiceId(valor: string): ProblemaDoVoiceId | null {
  const id = valor.trim();
  if (id === "") return "vazio";
  return PADRAO_VOICE_ID.test(id) ? null : "formato";
}

/** O id como ele deve ser gravado: sem espaço acidental nas pontas. */
export function normalizarVoiceId(valor: string): string {
  return valor.trim();
}
