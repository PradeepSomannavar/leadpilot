/**
 * O telefone do contato no formato que o Google casa: E.164 (`+` e só dígitos,
 * com o código do país) e SHA-256 em hexadecimal minúsculo.
 */
import { createHash } from "node:crypto";

export function telefoneE164(phone: string | null | undefined): string | null {
  const digits = (phone ?? "").replace(/\D/g, "");
  if (digits.length < 8 || digits.length > 15) return null;
  return `+${digits}`;
}

export function telefoneCriptografado(phone: string | null | undefined): string | null {
  const e164 = telefoneE164(phone);
  return e164 ? createHash("sha256").update(e164).digest("hex") : null;
}
