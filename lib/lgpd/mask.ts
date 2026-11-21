/** PII masking helpers for LGPD preview endpoints. */

export function maskEmail(email: string | null | undefined): string | null {
  if (!email) return null;
  const atIdx = email.indexOf("@");
  if (atIdx <= 0) return "***";
  const local = email.slice(0, atIdx);
  const domain = email.slice(atIdx); // includes @
  const prefix = local[0] ?? "*";
  return `${prefix}***${domain}`;
}

export function maskPhone(phone: string | null | undefined): string | null {
  if (!phone) return null;
  // Strip non-digits to extract last 4
  const digits = phone.replace(/\D/g, "");
  if (digits.length < 4) return "(**) ****-****";
  const last4 = digits.slice(-4);
  return `(**) ****-${last4}`;
}

/** O CPF do titular, mascarado, para o PDF de acesso (issue #2341). */
export function mascaraCpf(cpf: string | null | undefined): string | null {
  const digitos = (cpf ?? "").replace(/\D/g, "");
  if (digitos.length < 5) return null;
  const vistos = digitos.slice(-4);
  if (digitos.length !== 11) return `${"*".repeat(digitos.length - 4)}${vistos}`;
  const dig = (i: number) => (i >= digitos.length - 4 ? digitos[i]! : "*");
  const bloco = (de: number, ate: number) =>
    Array.from({ length: ate - de }, (_, k) => dig(de + k)).join("");
  return `${bloco(0, 3)}.${bloco(3, 6)}.${bloco(6, 9)}-${bloco(9, 11)}`;
}
