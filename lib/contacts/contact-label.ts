
import { phoneForDisplay } from "@/lib/channels/phone-variants";

export interface NameableContact {
  display_name?: string | null;
  name?: string | null;
  phone_number?: string | null;
}

export const NO_NAME = "No name";

export function isTechnicalIdentifier(value: string): boolean {
  const v = value.trim();
  if (v === "") return true;
  if (/@(lid|c\.us|s\.whatsapp\.net|g\.us)\b/i.test(v)) return true;
  if (/^contato\s+\d+$/i.test(v)) return true;
  if (/^\d{9,}$/.test(v)) return true;
  return false;
}

export function contactName(c: NameableContact | null | undefined): string | null {
  if (!c) return null;
  for (const raw of [c.name, c.display_name]) {
    const v = (raw ?? "").trim();
    if (v !== "" && !isTechnicalIdentifier(v)) return v;
  }
  return null;
}

export function contactLabel(
  c: NameableContact | null | undefined,
  t: (text: string) => string = (textLocal) => textLocal,
): string {
  if (!c) return t(NO_NAME);

  const nameLocal = contactName(c);
  if (nameLocal) return nameLocal;

  const tel = (c.phone_number ?? "").trim();
  if (tel !== "") return phoneForDisplay(tel);

  return t(NO_NAME);
}

export function labelForTeam(
  c: (NameableContact & { address_book_name?: string | null }) | null | undefined,
  t: (textLocal2: string) => string = (textLocal3) => textLocal3,
): string {
  const chosen = (c?.name ?? "").trim();
  if (chosen !== "" && !isTechnicalIdentifier(chosen)) return chosen;
  const calendar = (c?.address_book_name ?? "").trim();
  if (calendar !== "" && !isTechnicalIdentifier(calendar)) return calendar;
  return contactLabel(c, t);
}
