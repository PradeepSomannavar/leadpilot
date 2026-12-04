
export const PADRAO_VOICE_ID = /^[A-Za-z0-9_-]{8,64}$/;


export type ProblemaDoVoiceId = "vazio" | "formato";

export function problemaNoVoiceId(value: string): ProblemaDoVoiceId | null {
  const id = value.trim();
  if (id === "") return "vazio";
  return PADRAO_VOICE_ID.test(id) ? null : "formato";
}


export function normalizarVoiceId(value: string): string {
  return value.trim();
}
