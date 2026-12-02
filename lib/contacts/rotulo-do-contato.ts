
import { phoneForDisplay } from "@/lib/channels/phone-variants";

export interface ContatoNomeavel {
  display_name?: string | null;
  name?: string | null;
  phone_number?: string | null;
}

export const SEM_NOME = "No name";

export function ehIdentificadorTecnico(value: string): boolean {
  const v = value.trim();
  if (v === "") return true;
  if (/@(lid|c\.us|s\.whatsapp\.net|g\.us)\b/i.test(v)) return true;
  if (/^contato\s+\d+$/i.test(v)) return true;
  if (/^\d{9,}$/.test(v)) return true;
  return false;
}

export function nomeDoContato(c: ContatoNomeavel | null | undefined): string | null {
  if (!c) return null;
  for (const raw of [c.name, c.display_name]) {
    const v = (raw ?? "").trim();
    if (v !== "" && !ehIdentificadorTecnico(v)) return v;
  }
  return null;
}

export function rotuloDoContato(
  c: ContatoNomeavel | null | undefined,
  t: (text: string) => string = (textLocal) => textLocal,
): string {
  if (!c) return t(SEM_NOME);

  const nameLocal = nomeDoContato(c);
  if (nameLocal) return nameLocal;

  const tel = (c.phone_number ?? "").trim();
  if (tel !== "") return phoneForDisplay(tel);

  return t(SEM_NOME);
}

export function rotuloParaAEquipe(
  c: (ContatoNomeavel & { address_book_name?: string | null }) | null | undefined,
  t: (textLocal2: string) => string = (textLocal3) => textLocal3,
): string {
  const chosen = (c?.name ?? "").trim();
  if (chosen !== "" && !ehIdentificadorTecnico(chosen)) return chosen;
  const calendar = (c?.address_book_name ?? "").trim();
  if (calendar !== "" && !ehIdentificadorTecnico(calendar)) return calendar;
  return rotuloDoContato(c, t);
}
