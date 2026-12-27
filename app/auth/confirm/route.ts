import { NextResponse, type NextRequest } from "next/server";
import type { EmailOtpType } from "@supabase/supabase-js";

import { createClient } from "@/lib/supabase/server";
import { ensureTenantForUser } from "@/lib/auth/provision";
import { decideSignupInvitation } from "@/lib/auth/invitation-in-signup";
import { signupMode } from "@/lib/auth/registration-policy";
import { applyInvitation } from "@/lib/auth/apply-invitation";
import { invalidateUser } from "@/lib/auth/short-lived-cache";
import { audit } from "@/lib/audit";
import { env } from "@/lib/env";

export async function GET(request: NextRequest) {
  const url = request.nextUrl;
  const tokenHash = url.searchParams.get("token_hash");
  const code = url.searchParams.get("code");
  const type = url.searchParams.get("type");

  if (tokenHash && type) {
    const continuar = new URL("/login/continuar", env.NEXT_PUBLIC_APP_URL);
    continuar.searchParams.set("type", type);
    continuar.searchParams.set("token_hash", tokenHash);
    return NextResponse.redirect(continuar);
  }

  return confirmar({ tokenHash: null, code, type: type as EmailOtpType | null, request, status: 307 });
}

export async function POST(request: NextRequest) {
  const form = await request.formData().catch(() => null);
  const campo = (nome: string) => {
    const valor = form?.get(nome);
    return typeof valor === "string" && valor.length > 0 ? valor : null;
  };
  return confirmar({
    tokenHash: campo("token_hash"),
    code: null,
    type: campo("type") as EmailOtpType | null,
    request,
    status: 303,
  });
}

async function confirmar({
  tokenHash,
  code,
  type,
  request,
  status,
}: {
  tokenHash: string | null;
  code: string | null;
  type: EmailOtpType | null;
  request: NextRequest;
  status: 303 | 307;
}) {
  const requestId = request.headers.get("x-request-id");

  const redirectTo = (path: string) => NextResponse.redirect(new URL(path, env.NEXT_PUBLIC_APP_URL), status);

  if (!(tokenHash && type) && !code) {
    return redirectTo("/login?error=link_invalido");
  }

  const viaTokenHash = Boolean(tokenHash && type);

  const supabase = await createClient();
  const { data, error } =
    tokenHash && type
      ? await supabase.auth.verifyOtp({ type, token_hash: tokenHash })
      : await supabase.auth.exchangeCodeForSession(code as string);

  let usuario = data?.user ?? null;
  let sessaoPreservada = false;
  if (error || !usuario) {
    const { data: jaAutenticado } = await supabase.auth.getUser();
    if (jaAutenticado.user) {
      usuario = jaAutenticado.user;
      sessaoPreservada = true;
    }
  }

  if (!usuario) {
    await audit({
      action: "auth.email_link_rejected",
      metadata: { type, formato: viaTokenHash ? "token_hash" : "code", reason: error?.message ?? "no_user" },
      requestId,
    });
    return redirectTo(viaTokenHash ? "/login?error=link_invalido" : "/login?error=template_padrao");
  }

  invalidateUser(usuario.id);

  if (sessaoPreservada) {
    await audit({
      action: "auth.email_link_rejected",
      actorUserId: usuario.id,
      metadata: {
        type,
        formato: viaTokenHash ? "token_hash" : "code",
        reason: error?.message ?? "no_user",
        sessao_preservada: true,
      },
      requestId,
    });
  }

  if (type === "recovery") {
    return redirectTo("/login/reset");
  }

  const decisao = decideSignupInvitation(usuario);

  if (decisao.tipo === "recusar") {
    await audit({
      action: "auth.signup_provision_recusado",
      actorUserId: usuario.id,
      metadata: { motivo: decisao.motivo },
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
    if (aceite.ok) return redirectTo("/app");

    return redirectTo(`/team/accept-invite/${decisao.token}`);
  }

  const modo = await signupMode();
  if (modo === "so_convite") {
    await audit({
      action: "auth.signup_provision_recusado",
      actorUserId: usuario.id,
      metadata: { motivo: "somente_convite" },
      requestId,
    });
    return redirectTo("/login?error=cadastro_por_convite");
  }

  if (modo === "com_aprovacao") return redirectTo("/get-started");

  try {
    await ensureTenantForUser(usuario, {
      pistas: { acceptLanguage: request.headers.get("accept-language") },
    });
  } catch (e) {
    await audit({
      action: "auth.signup_provision_failed",
      actorUserId: usuario.id,
      metadata: { reason: e instanceof Error ? e.message : String(e) },
      requestId,
    });
    // passou).
    return redirectTo("/get-started");
  }

  void audit({
    action: "auth.signup_confirmed",
    actorUserId: usuario.id,
    metadata: {},
    requestId,
  });

  return redirectTo("/onboarding/welcome");
}
