/** Server guard for /admin/* (Super-Admin Platform sub-product). */
import { headers } from "next/headers";
import { redirect } from "next/navigation";
import type { NextResponse } from "next/server";
import type { User } from "@supabase/supabase-js";
import { fail, type ApiError } from "@/lib/api/wrappers";
import { EscritaDePlatformAdminNegada } from "@/lib/auth/recusa-de-escrita-de-admin";
import { safeNext } from "@/lib/auth/safe-next";
import { mfaEmDividaEstrita } from "@/lib/auth/server";
import { createClient } from "@/lib/supabase/server";

export interface PlatformAdminInfo {
  user_id: string;
  scope: string;
  mfa_required: boolean;
}

export interface PlatformAdminContext {
  user: User;
  platformAdmin: PlatformAdminInfo;
}

export async function requirePlatformAdmin(): Promise<PlatformAdminContext> {
  const supabase = await createClient();

  const {
    data: { user },
  } = await supabase.auth.getUser();
  if (!user) {
    redirect("/login?next=/admin");
  }

  // platform_admins RLS: only platform admins read; non-admins get null → forbid.
  const { data: paRow } = await supabase
    .from("platform_admins")
    .select("user_id, scope, mfa_required, revoked_at")
    .eq("user_id", user.id)
    .is("revoked_at", null)
    .maybeSingle();

  if (!paRow) {
    redirect("/admin/forbidden");
  }

  // Quem TEM fator prova nesta sessão, exigido ou não pela política — a mesma
  // regra de `mfaEmDivida`.
  const hasFactor = !!user.factors?.some((f) => f.factor_type === "totp" && f.status === "verified");
  if (paRow.mfa_required || hasFactor) {
    const { data: aalData } = await supabase.auth.mfa.getAuthenticatorAssuranceLevel();
    if (aalData?.currentLevel !== "aal2") await mfaChallenge();
  }

  return {
    user,
    platformAdmin: {
      user_id: paRow.user_id,
      scope: paRow.scope,
      mfa_required: paRow.mfa_required,
    },
  };
}

/**
 * A sessão que não provou o fator: a TELA vai ao desafio, de volta para a página
 * do painel onde estava, e a ROTA responde 403 `mfa_required`, com um erro só. …
 */
async function mfaChallenge(): Promise<never> {
  const path = (await headers()).get("x-pathname");
  const destination = /^\/admin(\/|$)/.test(path ?? "") ? safeNext(path, "/admin") : "/admin";
  try {
    redirect(`/login/mfa?next=${encodeURIComponent(destination)}`);
  } catch (redirectLocal) {
    const refusal = new EscritaDePlatformAdminNegada("mfa_required");
    throw Object.assign(refusal, {
      digest: redirectLocal instanceof Error && "digest" in redirectLocal ? redirectLocal.digest : undefined,
    });
  }
}


export { EscritaDePlatformAdminNegada };


export async function requirePlatformAdminEscrita(): Promise<PlatformAdminContext> {
  const ctx = await requirePlatformAdmin();
  if (ctx.platformAdmin.scope !== "full") {
    throw new EscritaDePlatformAdminNegada("forbidden_scope");
  }
  if (await mfaEmDividaEstrita()) {
    throw new EscritaDePlatformAdminNegada("mfa_required");
  }
  return ctx;
}


export function falhaDaEscritaDePlatformAdmin(
  err: unknown,
  requestId?: string,
  refusalMessage = "Platform admin required",
): NextResponse<ApiError> {
  if (err instanceof EscritaDePlatformAdminNegada) return fail(err.code, err.message, 403, { requestId });
  return fail("forbidden", refusalMessage, 403, { requestId });
}
