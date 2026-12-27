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

/** GET /auth/callback — a VOLTA da entrada com Google (issue #1388). */
export async function GET(request: NextRequest) {
  const url = request.nextUrl;
  const code = url.searchParams.get("code");
  const next = url.searchParams.get("next");
  const convite = url.searchParams.get("convite");
  const requestId = request.headers.get("x-request-id");

  // NUNCA usar url.origin aqui: é derivado do header Host, que o proxy/container
  // pode entregar como o bind interno (ex.:
  const redirectTo = (path: string) =>
    NextResponse.redirect(new URL(path, env.NEXT_PUBLIC_APP_URL));

  // A volta para uma tela que EXIGE sessão. Toda saída de sucesso desta rota
  // passa por aqui;
  const paraTelaAutenticada = async (path: string) => {
    const marca = await outputBranding(null);
    return bridgeResponse(path, marca.nome, "Going back to the system…");
  };

  // O Google devolve `error=access_denied` quando a pessoa fecha a tela de
  // consentimento.
  const erroDoProvedor = url.searchParams.get("error");
  if (erroDoProvedor) {
    return redirectTo("/login?error=entrada_com_google_cancelada");
  }

  if (!code) {
    return redirectTo("/login?error=entrada_com_google");
  }

  // O cliente de sempre (jar Strict): o verificador já viajou até aqui, e é este
  // que grava o cookie de SESSÃO.
  const supabase = await createClient();
  const { data, error } = await supabase.auth.exchangeCodeForSession(code);

  if (error || !data?.user) {
    await audit({
      action: "auth.google_signin_failed",
      metadata: {
        motivo: "troca_do_code_falhou",
        // Texto de terceiro indo para uma tabela append-only: teto explícito, em
        // vez de confiar no tamanho que o provedor decidir mandar.
        reason: (error?.message ?? "no_user").slice(0, 200),
      },
      requestId,
    });
    return redirectTo("/login?error=entrada_com_google");
  }

  const usuario = data.user;

  // Entrar de novo é o jeito que a pessoa tem de "atualizar" o que vê. O cache
  // curto de autorização só é derrubado por quem escreve PELO APP;
  invalidateUser(usuario.id);

  // O Google autentica com dois fatores (e a conta pode tê-los).
  const { data: fatores } = await supabase.auth.mfa.listFactors();
  const totpVerificado = fatores?.totp?.find((f) => f.status === "verified");
  const confiavel =
    !!totpVerificado && !!data.session && (await recognizeTrustedDevice(usuario.id, totpVerificado.id, data.session.access_token));
  if (totpVerificado && !confiavel) {
    const params = new URLSearchParams({ factor: totpVerificado.id, next: safeNext(next, "/app") });
    // O PEDIDO do código também é tela que EXIGE sessão: `/login/mfa` faz
    // `getUser()` e, sem usuário, devolve para `/login`.
    return await paraTelaAutenticada(`/login/mfa?${params}`);
  }

  // ENTRADA: já existe vínculo. Provisionar ou reaplicar convite aqui seria
  // refazer trabalho que já está feito — e recusar pelo modo de cadastro …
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
    // ENTRADA: o destino é `/app` (ou o `next` pedido) — tela COM sessão, logo
    // ponte e não 302 (issue #1646).
    return await paraTelaAutenticada(safeNext(next, "/app"));
  }

  // TERCEIRA população, e ela não estava no desenho: quem TEVE organização e
  // perdeu o acesso.
  if (await wasAccessRevoked(usuario.id)) {
    await audit({
      action: "auth.signup_provision_recusado",
      actorUserId: usuario.id,
      metadata: { motivo: "acesso_revogado", provider: "google" },
      requestId,
    });
    return redirectTo("/login?error=acesso_revogado");
  }

  // CADASTRO: sem vínculo, este é um primeiro acesso. Daqui para baixo é o
  // mesmo miolo do `/auth/confirm`, e pelas mesmas razões — o comentário de lá …
  const decisao = decideSignupInvitation(usuario, convite);

  if (decisao.tipo === "recusar") {
    await audit({
      action: "auth.signup_provision_recusado",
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
    // Convite aceito: a pessoa cai autenticada no app, pela ponte.
    if (aceite.ok) return await paraTelaAutenticada("/app");

    // Convite revogado, ou banco fora: a tela de aceite continua existindo e
    // sabe explicar cada caso.
    return redirectTo(`/team/accept-invite/${decisao.token}`);
  }

  // A trava da política de cadastro, depois de `decidirConviteDoSignup` de
  // propósito:
  const modo = await signupMode();
  if (modo === "so_convite") {
    await audit({
      action: "auth.signup_provision_recusado",
      actorUserId: usuario.id,
      metadata: { motivo: "somente_convite", provider: "google" },
      requestId,
    });
    return redirectTo("/login?error=cadastro_por_convite");
  }

  // COM APROVAÇÃO (migration 0383): a empresa NÃO nasce aqui. O pedido é
  // enviado em `/get-started`, que é onde já chega quem ficou sem empresa por …
  if (modo === "com_aprovacao") return await paraTelaAutenticada("/get-started");

  try {
    // A volta do Google não traz nada nosso além da URL: o idioma da tela e o
    // fuso do navegador vieram nela (`urlDeRetornoDoGoogle`), e são só PISTAS …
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
    // A sessão JÁ está firmada. Mandar para `/login` deixava a pessoa logada e
    // sem organização, sem caminho de volta — ver `recoverOrganization.ts`.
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
