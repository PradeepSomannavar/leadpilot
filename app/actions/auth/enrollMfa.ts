"use server";

import QRCode from "qrcode";
import { redirect } from "next/navigation";

import { outputBranding } from "@/lib/branding/saida";
import { createClient } from "@/lib/supabase/server";
import { logger } from "@/lib/logger";
import { sessionAal } from "@/lib/auth/server";

export type EnrollMfaResult =
  | { ok: true; factor_id: string; qr_data_url: string; uri: string; secret: string }
  | { ok: false; error: "enroll_failed"; message?: string }
  | { ok: false; error: "mfa_required" };

/** Starts a TOTP enrollment. Returns factor_id + QR data URL (PNG) + raw URI. */
export async function enrollMfa(): Promise<EnrollMfaResult> {
  const supabase = await createClient();
  const {
    data: { user },
  } = await supabase.auth.getUser();
  if (!user) redirect("/login");

  // Drop any stale unverified TOTP factors (idempotent re-enroll).
  const { data: existing, error: listErr } = await supabase.auth.mfa.listFactors();
  // Without the list, we cannot tell whether the account already has a factor:
  // reject instead of treating it as first-time enrollment.
  if (listErr) return { ok: false, error: "enroll_failed", message: listErr.message };

  // A user who ALREADY has a verified factor can enroll another only after
  // proving the current one in this session (exactly `aal2`).
  const hasVerifiedFactor = existing?.all?.some(
    (f) => f.factor_type === "totp" && f.status === "verified",
  );
  if (hasVerifiedFactor && (await sessionAal()) !== "aal2") {
    return { ok: false, error: "mfa_required" };
  }

  for (const f of existing?.all ?? []) {
    if (f.factor_type === "totp" && f.status === "unverified") {
      // This result was ignored. A silent failure leaves the old factor in place,
      // and new enrollment fails with GoTrue's "already exists" — which the screen shows …
      const { error: unenrollErr } = await supabase.auth.mfa.unenroll({ factorId: f.id });
      if (unenrollErr) {
        logger.error("[mfa-cadastro] o fator não confirmado não pôde ser removido", {
          factor_id: f.id,
          code: unenrollErr.code,
          error: unenrollErr.message,
        });
      }
    }
  }

  // `friendlyName` is NOT part of the `otpauth://` URI (verified against GoTrue
  // v2.188.1);
  const brand = await outputBranding(null);
  const { data, error } = await supabase.auth.mfa.enroll({
    factorType: "totp",
    friendlyName: `Acesso ${new Date().toISOString().slice(0, 10)}`,
    issuer: brand.nome,
  });
  if (error || !data) {
    // The provider's reason is hidden from the screen (#3156) but must be recorded somewhere:
    logger.error("[mfa-cadastro] o provedor recusou o cadastro do fator", {
      code: error?.code,
      error: error?.message,
    });
    return { ok: false, error: "enroll_failed", message: error?.message };
  }

  // supabase-js returns: { id, type: "totp", totp: { qr_code (svg string), uri, secret } }
  // We re-render the URI to a PNG data URL for predictable rendering.
  const uri = data.totp.uri;
  const qr_data_url = await QRCode.toDataURL(uri, {
    errorCorrectionLevel: "M",
    margin: 1,
    width: 240,
  });

  return {
    ok: true,
    factor_id: data.id,
    qr_data_url,
    uri,
    secret: data.totp.secret,
  };
}
