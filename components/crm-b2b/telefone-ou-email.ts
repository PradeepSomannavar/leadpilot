import { normalizePhoneBR } from "@/lib/channels/phone-variants";

export function telefoneOuEmail(
  text: string,
): { phone_number: string } | { email: string } | null {
  const clean = text.trim();
  if (/^[^\s@]+@[^\s@]+\.[^\s@]+$/.test(clean)) return { email: clean.toLowerCase() };
  const phone = normalizePhoneBR(clean);
  return phone ? { phone_number: phone } : null;
}
