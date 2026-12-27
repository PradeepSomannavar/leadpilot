import { NextResponse, type NextRequest } from "next/server";

import { createClient } from "@/lib/supabase/server";
import { ensureTenantForUser, activeLink } from "@/lib/auth/provision";
import { wasAccessRevoked } from "@/lib/auth/revoked-membership";
import { decideSignupInvitation } from "@/lib/auth/invitation-in-signup";
import { signupMode } from "@/lib/auth/registration-policy";
import { applyInvitation } from "@/lib/auth/apply-invitation";
import { bridgeResponse } from "@/lib/auth/return-bridge";
import { safeNext } from "@/lib/auth/safe-next";
import { recognizeTrustedDevice } from "@/lib/auth/device-trusted";
import { invalidateUser } from "@/lib/auth/short-lived-cache";
import { audit } from "@/lib/audit";
import { outputBranding } from "@/lib/branding/exit";
import { env } from "@/lib/env";

export async function GET(request: NextRequest) {
  const url = request.nextUrl;
  const code = url.searchParams.get("code");
  const next = url.searchParams.get("next");
  const convite = url.searchParams.get("convite");
  const requestId = request.headers.get("x-request-id");

  const redirectTo = (path: string) =>
    NextResponse.redirect(new URL(path, env.NEXT_PUBLIC_APP_URL));

  const paraTelaAutenticada = async (path: string) => {
    const marca = await outputBranding(null);
    return bridgeResponse(path, marca.nome, "Going back to the system…");
  };

  // consentimento.
  const erroDoProvedor = url.searchParams.get("error");
  if (erroDoProvedor) {
    return redirectTo("/login?error=entrada_com_google_cancelada");
  }

  if (!code) {
    return redirectTo("/login?error=entrada_com_google");
  }

  const supabase = await createClient();
  const { data, error } = await supabase.auth.exchangeCodeForSession(code);

  if (error || !data?.user) {
    await audit({
      action: "auth.google_signin_failed",
      metadata: {
        motivo: "troca_do_code_falhou",
        // vez de confiar no tamanho que o provedor decidir mandar.
        reason: (error?.message ?? "no_user").slice(0, 200),
      },
      requestId,
    });
    return redirectTo("/login?error=entrada_com_google");
  }

  const usuario = data.user;

  invalidateUser(usuario.id);

  const { data: fatores } = await supabase.auth.mfa.listFactors();
  const totpVerificado = fatores?.totp?.find((f) => f.status === "verified");
  const confiavel =
    !!totpVerificado && !!data.session && (await recognizeTrustedDevice(usuario.id, totpVerificado.id, data.session.access_token));
  if (totpVerificado && !confiavel) {
    const params = new URLSearchParams({ factor: totpVerificado.id, next: safeNext(next, "/app") });
    return await paraTelaAutenticada(`/login/mfa?${params}`);
  }

  let organizacaoId: string | null;
  try {
    organizacaoId = await activeLink(usuario.id);
  } catch (e) {
    await audit({
      action: "auth.google_signin_failed",
      actorUserId: usuario.id,
      metadata: {
        motivo: "leitura_do_vinculo_falhou",
        reason: e instanceof Error ? e.message.slice(0, 200) : "erro_desconhecido",
      },
      requestId,
    });
    return redirectTo("/login?error=entrada_com_google");
  }

  if (organizacaoId) {
    await audit({
      action: "auth.login_success",
      actorUserId: usuario.id,
      metadata: { provider: "google" },
      requestId,
    });
    return await paraTelaAutenticada(safeNext(next, "/app"));
  }

  // perdeu o acesso.
  if (await wasAccessRevoked(usuario.id)) {
    await audit({
      action: "auth.signup_provision_rejected",
      actorUserId: usuario.id,
      metadata: { motivo: "acesso_revogado", provider: "google" },
      requestId,
    });
    return redirectTo("/login?error=acesso_revogado");
  }

  const decisao = decideSignupInvitation(usuario, convite);

  if (decisao.tipo === "recusar") {
    await audit({
      action: "auth.signup_provision_rejected",
      actorUserId: usuario.id,
      metadata: { motivo: decisao.motivo, provider: "google" },
      requestId,
    });
    return redirectTo("/login?error=convite_invalido");
  }

  if (decisao.tipo === "convite") {
    const aceite = await applyInvitation({
      userId: usuario.id,
      payload: decisao.payload,
      requestId,
    });
    if (aceite.ok) return await paraTelaAutenticada("/app");

    return redirectTo(`/team/accept-invite/${decisao.token}`);
  }

  const modo = await signupMode();
  if (modo === "so_convite") {
    await audit({
      action: "auth.signup_provision_rejected",
      actorUserId: usuario.id,
      metadata: { motivo: "somente_convite", provider: "google" },
      requestId,
    });
    return redirectTo("/login?error=cadastro_por_convite");
  }

  if (modo === "com_aprovacao") return await paraTelaAutenticada("/get-started");

  try {
    await ensureTenantForUser(usuario, {
      source: "signup",
      pistas: {
        idioma: url.searchParams.get("idioma"),
        fuso: url.searchParams.get("fuso"),
        acceptLanguage: request.headers.get("accept-language"),
      },
    });
  } catch (e) {
    await audit({
      action: "auth.signup_provision_failed",
      actorUserId: usuario.id,
      metadata: { reason: e instanceof Error ? e.message : String(e), provider: "google" },
      requestId,
    });
    return await paraTelaAutenticada("/get-started");
  }

  void audit({
    action: "auth.signup_confirmed",
    actorUserId: usuario.id,
    metadata: { provider: "google" },
    requestId,
  });

  return await paraTelaAutenticada("/onboarding/welcome");
}
