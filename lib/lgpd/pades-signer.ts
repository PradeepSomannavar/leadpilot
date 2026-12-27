/** PAdES signing for LGPD export PDFs. */

import { createHash } from "node:crypto";

export interface SignResult {
  signed: Buffer;
  sha256: string;
  signed_pades: boolean;
  warning?: "pades_key_missing";
}

export function isPadesConfigured(): boolean {
  const key = process.env.LGPD_SIGNING_KEY;
  return Boolean(key && key.length > 10);
}

function sha256Hex(buffer: Buffer): string {
  return createHash("sha256").update(buffer).digest("hex");
}

/** Sign (or stub-sign) a PDF buffer. */
export async function signPdfPades(buffer: Buffer): Promise<SignResult> {
  if (!isPadesConfigured()) {
    return {
      signed: buffer,
      sha256: sha256Hex(buffer),
      signed_pades: false,
      warning: "pades_key_missing",
    };
  }

  // TODO(LGPD): wire node-signpdf + @signpdf/signer-p12 once cert is provisioned.
  return {
    signed: buffer,
    sha256: sha256Hex(buffer),
    signed_pades: false,
    warning: "pades_key_missing",
  };
}
