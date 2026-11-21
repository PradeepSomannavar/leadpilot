/**
 * O telefone do contato no formato que o Google casa: E.164 (`+` e só dígitos,
 * com o código do país) e SHA-256 em hexadecimal minúsculo.
 */
import { createHash } from "node:crypto";

export function telefoneE164(telefone: string | null | undefined): string | null {
  const digitos = (telefone ?? "").replace(/\D/g, "");
  if (digitos.length < 8 || digitos.length > 15) return null;
  return `+${digitos}`;
}

export function telefoneCriptografado(telefone: string | null | undefined): string | null {
  const e164 = telefoneE164(telefone);
  return e164 ? createHash("sha256").update(e164).digest("hex") : null;
}
