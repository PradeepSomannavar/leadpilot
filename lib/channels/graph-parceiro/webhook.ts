import { createHmac, timingSafeEqual } from "node:crypto";

export const PREFIXO_DO_SEGREDO = "whsec_";

export const HEADER_ASSINATURA = "x-datafy-signature-256";
export const HEADER_TIMESTAMP = "x-datafy-timestamp";

export function verifyGraphPartnerSignature(
  rawBody: string,
  signatureHeader: string | null,
  timestampHeader: string | null,
  secret: string | null,
): boolean {
  if (!signatureHeader || !timestampHeader || !secret?.startsWith(PREFIXO_DO_SEGREDO)) return false;

  const [something, hex] = signatureHeader.split("=");
  if (something !== "sha256" || !hex) return false;

  const expected = createHmac("sha256", secret)
    .update(`${timestampHeader}.${rawBody}`, "utf8")
    .digest("hex");
  const a = Buffer.from(hex, "utf8");
  const b = Buffer.from(expected, "utf8");
  // Tamanhos diferentes fariam `timingSafeEqual` LANÇAR; comparar antes evita
  // que uma assinatura malformada vire 500 em vez de 401.
  if (a.length !== b.length) return false;
  return timingSafeEqual(a, b);
}
