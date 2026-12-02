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


export function mascaraCpf(cpf: string | null | undefined): string | null {
  const digits = (cpf ?? "").replace(/\D/g, "");
  if (digits.length < 5) return null;
  const seenItems = digits.slice(-4);
  if (digits.length !== 11) return `${"*".repeat(digits.length - 4)}${seenItems}`;
  const dig = (i: number) => (i >= digits.length - 4 ? digits[i]! : "*");
  const block = (of: number, until: number) =>
    Array.from({ length: until - of }, (_, k) => dig(of + k)).join("");
  return `${block(0, 3)}.${block(3, 6)}.${block(6, 9)}-${block(9, 11)}`;
}
