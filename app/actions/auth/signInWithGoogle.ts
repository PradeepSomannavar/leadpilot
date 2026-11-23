"use server";

import { headers } from "next/headers";

import { createClientDeEntradaComGoogle } from "@/lib/supabase/server";
import { urlDeRetornoDoGoogle } from "@/lib/auth/entrada-com-google";
import { estadoDoProvedorGoogle } from "@/lib/auth/provedor-google";
import { audit } from "@/lib/audit";
import { env } from "@/lib/env";

export type SignInWithGoogleResult =
  /** The screen navigates to `url` using `window.location.assign` (see below). */
  | { ok: true; url: string }
  | {
      ok: false;
      /** `google_indisponivel` means the provider is not enabled on this installation. */
      error: "google_indisponivel" | "erro_inesperado";
    };

/** Sign in with Google — the OUTBOUND half of OAuth. */
export async function signInWithGoogle(
  params: { next?: string; convite?: string; idioma?: string; fuso?: string } = {},
): Promise<SignInWithGoogleResult> {
  const hdrs = await headers();
  const requestId = hdrs.get("x-request-id");

  // Check first: GoTrue would only say "provider is not enabled" later,
  // after the browser had already left the CRM (issue #1652).
  const state = await estadoDoProvedorGoogle();
  if (state === "desligado") {
    return { ok: false, error: "google_indisponivel" };
  }

  const supabase = await createClientDeEntradaComGoogle();

  const { data, error } = await supabase.auth.signInWithOAuth({
    provider: "google",
    options: { redirectTo: urlDeRetornoDoGoogle(env.NEXT_PUBLIC_APP_URL, params) },
  });

  if (error || !data?.url) {
    // GoTrue returns "Unsupported provider: provider is not enabled"
    // when the project has not enabled Google as a provider — the operator must …
    const indisponivel = /provider is not enabled|unsupported provider/i.test(error?.message ?? "");

    await audit({
      action: "auth.google_signin_failed",
      metadata: {
        motivo: indisponivel ? "provedor_indisponivel" : "url_ausente",
        reason: error?.message ?? "data.url ausente",
      },
      requestId,
    });

    return { ok: false, error: indisponivel ? "google_indisponivel" : "erro_inesperado" };
  }

  // This response sends the PKCE verifier's Set-Cookie headers; the screen navigates.
  return { ok: true, url: data.url };
}
