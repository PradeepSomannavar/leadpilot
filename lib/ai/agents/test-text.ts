


export const TEST_TEXT_LIMIT = 4000;


export const TEST_REPLY_LIMIT = 8000;


const CUTOFF_MARKER = "… (truncado)";


export function testText(value: unknown, limit: number): string | null {
  if (typeof value !== "string") return null;
  const trimmed = value.trim();
  if (trimmed === "") return null;
  if (trimmed.length <= limit) return trimmed;

  return `${trimmed.slice(0, limit - CUTOFF_MARKER.length)}${CUTOFF_MARKER}`;
}


export function testQuestion(value: unknown): string | null {
  return testText(value, TEST_TEXT_LIMIT);
}


export function testReply(value: unknown): string | null {
  return testText(value, TEST_REPLY_LIMIT);
}
