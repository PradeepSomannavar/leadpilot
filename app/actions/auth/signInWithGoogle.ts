"use server";

import { headers } from "next/headers";

import { createClientDeEntradaComGoogle } from "@/lib/supabase/server";
import { urlDeRetornoDoGoogle } from "@/lib/auth/entrada-com-google";
import { estadoDoProvedorGoogle } from "@/lib/auth/provedor-google";
import { audit } from "@/lib/audit";
import { env } from "@/lib/env";

export type SignInWithGoogleResult =
  /** A tela navega para `url` com `window.location.assign` (ver abaixo). */
  | { ok: true; url: string }
  | {
      ok: false;
      /** `google_indisponivel` = o provedor não está habilitado nesta instalação. */
      error: "google_indisponivel" | "erro_inesperado";
    };

/** Entrada com Google — a METADE DE IDA do OAuth. */
export async function signInWithGoogle(
  params: { next?: string; convite?: string; idioma?: string; fuso?: string } = {},
): Promise<SignInWithGoogleResult> {
  const hdrs = await headers();
  const requestId = hdrs.get("x-request-id");

  // Antes de qualquer coisa: o GoTrue só diria "provider is not enabled" lá na
  // frente, com o navegador já fora do CRM (issue #1652).
  const estado = await estadoDoProvedorGoogle();
  if (estado === "desligado") {
    return { ok: false, error: "google_indisponivel" };
  }

  const supabase = await createClientDeEntradaComGoogle();

  const { data, error } = await supabase.auth.signInWithOAuth({
    provider: "google",
    options: { redirectTo: urlDeRetornoDoGoogle(env.NEXT_PUBLIC_APP_URL, params) },
  });

  if (error || !data?.url) {
    // "Unsupported provider: provider is not enabled" é o que o GoTrue responde
    // quando ninguém ligou o provedor Google no projeto — o operador precisa …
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

  // Os Set-Cookie do verificador de PKCE saem nesta resposta; a tela navega.
  return { ok: true, url: data.url };
}
