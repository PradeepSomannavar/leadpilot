
export const VOICE_ID_PATTERN = /^[A-Za-z0-9_-]{8,64}$/;


export type VoiceIdIssue = "vazio" | "formato";

export function voiceIdIssue(value: string): VoiceIdIssue | null {
  const id = value.trim();
  if (id === "") return "vazio";
  return VOICE_ID_PATTERN.test(id) ? null : "formato";
}


export function normalizeVoiceId(value: string): string {
  return value.trim();
}
