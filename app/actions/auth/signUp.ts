"use server";

import { headers } from "next/headers";

import { clientIpFromHeaders } from "@/lib/http/ip-do-cliente";
import { createClient } from "@/lib/supabase/server";
import { createAdminClient } from "@/lib/supabase/admin";
import { isModuleEnabled } from "@/lib/instalacao/modulos";
import { signupRequiresPlanSelection, readSignupPlans } from "@/lib/cobranca/cadastro";
import { createSubscriptionSignupIntent } from "@/lib/cobranca/intencao-assinada";
import {
  signupSchema,
  signupWithInvitationSchema,
  type SignupInput,
  type SignupWithInvitationInput,
} from "@/lib/auth/schemas";
import { verifyInviteToken } from "@/lib/auth/invite-token";
import { createInvitationAccount, readGoTruePublicConfig } from "@/lib/auth/convite-no-gotrue";
import { signupMode } from "@/lib/auth/politica-de-cadastro";
import { audit, hashEmail } from "@/lib/audit";
import { authRateLimited, AUTH_LIMITS } from "@/lib/auth/rate-limit";
import { env } from "@/lib/env";
import {
  CHAVE_FUSO_DO_CADASTRO,
  CHAVE_IDIOMA_DO_CADASTRO,
  signupHintsToStore,
} from "@/lib/auth/perfil-da-empresa-nova";

/** Sanitized hints under the keys provisioning reads. */
function hintMetadata(pistas: { idioma?: string; fuso?: string } | undefined): Record<string, string> {
  const limpas = signupHintsToStore(pistas ?? {});
  return {
    ...(limpas.idioma ? { [CHAVE_IDIOMA_DO_CADASTRO]: limpas.idioma } : {}),
    ...(limpas.fuso ? { [CHAVE_FUSO_DO_CADASTRO]: limpas.fuso } : {}),
  };
}

export type SignUpResult =
  | {
      ok: true;
      /**
       * The auth provider ALREADY opened the session in this `signUp()` call:
       * "Confirm email" is OFF, so there will be no link to …
       */
      sessao_ativa: boolean;
    }
  | {
      ok: false;
      /**
       * `somente_convite`: the installation is in `so_convite` mode and this
       * attempt did not include a valid invitation.
       */
      error:
        | "validation_error"
        | "rate_limited"
        | "signup_failed"
        | "somente_convite"
        | "conta_ja_existe"
        | "email_indisponivel";
      details?: Record<string, unknown>;
    };

/**
 * Self-service sign-up: creates the user in GoTrue and sends the confirmation
 * email.
 */
export async function signUp(
  input: SignupInput | SignupWithInvitationInput,
  /** Invitation token when creating an account to ACCEPT an invitation. */
  inviteToken?: string,
  /** The sign-up screen's language and the browser's time zone. */
  pistas?: { idioma?: string; fuso?: string },
): Promise<SignUpResult> {
  const hasInvitation = typeof inviteToken === "string" && inviteToken.trim() !== "";
  const parsed = hasInvitation
    ? signupWithInvitationSchema.safeParse(input)
    : signupSchema.safeParse(input);
  if (!parsed.success) {
    return {
      ok: false,
      error: "validation_error",
      details: parsed.error.flatten().fieldErrors,
    };
  }

  const hdrs = await headers();
  const origin = hdrs.get("origin") ?? env.NEXT_PUBLIC_APP_URL;
  const requestId = hdrs.get("x-request-id");
  const ip = clientIpFromHeaders(hdrs);
  const userAgent = hdrs.get("user-agent") ?? null;

  // Account creation is rare per person: a low per-IP limit discourages mass
  // organization creation (each sign-up provisions a tenant). Issue #64.
  if (await authRateLimited("signup", null, AUTH_LIMITS.signup)) {
    return { ok: false, error: "rate_limited" };
  }

  // Treat it as an invitation only if the token verifies AND matches this email.
  let invitation: string | null = null;
  if (hasInvitation && inviteToken) {
    const payload = verifyInviteToken(inviteToken);
    if (!payload) {
      return { ok: false, error: "validation_error", details: { invite: ["convite_invalido"] } };
    }
    if (payload.email.trim().toLowerCase() !== parsed.data.email.trim().toLowerCase()) {
      return { ok: false, error: "validation_error", details: { invite: ["email_divergente"] } };
    }
    invitation = inviteToken;
  }

  // The screen rejects this too, but clients can alter it: the action can be
  // called directly, so this guard is what enforces `so_convite` mode.
  if (invitation === null && (await signupMode()) === "so_convite") {
    await audit({
      action: "auth.signup_failed",
      metadata: { email_hash: hashEmail(parsed.data.email), reason: "somente_convite" },
      requestId,
      ip,
      userAgent,
    });
    return { ok: false, error: "somente_convite" };
  }

  const selectedPlan = !invitation && "cobranca_plan_id" in parsed.data ? parsed.data.cobranca_plan_id : undefined;
  let planoDaContratacao: string | null = null;
  if (!invitation) {
    const admin = createAdminClient();
    if (await isModuleEnabled(admin, "cobranca")) {
      // Reject BEFORE creating the GoTrue account what the trigger from 0679 would
      // reject later — otherwise the user would be left without an organization.
      const plans = await readSignupPlans(admin);
      if (selectedPlan) {
        if (!plans?.oferecidos.some((p) => p.id === selectedPlan)) {
          return { ok: false, error: "validation_error", details: { cobranca_plan_id: ["plano_indisponivel"] } };
        }
      } else if (!plans || signupRequiresPlanSelection(plans)) {
        return { ok: false, error: "validation_error", details: { cobranca_plan_id: ["plano_obrigatorio"] } };
      }
      if ("continuar_pagamento" in parsed.data && parsed.data.continuar_pagamento === true && selectedPlan) {
        const offered = plans?.oferecidos.find((p) => p.id === selectedPlan);
        if (offered?.trial_dias === 0) planoDaContratacao = offered.id;
      }
    }
  }

  // With `disable_signup` enabled in GoTrue, `POST /auth/v1/signup` is closed
  // to holders of the browser anon key, addressing the gap raised in this issue — the …
  if (invitation !== null && (await readGoTruePublicConfig())?.disable_signup === true) {
    const created = await createInvitationAccount({
      email: parsed.data.email,
      password: parsed.data.password,
      inviteToken: invitation,
      fullName: (parsed.data as SignupWithInvitationInput).full_name,
      emailRedirectTo: `${origin}/auth/confirm?type=signup`,
    });

    if (!created.ok) {
      await audit({
        action: "auth.signup_failed",
        metadata: {
          email_hash: hashEmail(parsed.data.email),
          // Same reasons as the path below, so the audit trail remains
          // distinguishable without a new mapping:
          reason: created.motivo === "conta_ja_existe" ? "conta_ja_existe_com_convite" : created.motivo,
          detalhe: created.detalhe ?? null,
          via: "admin_convite",
        },
        requestId,
        ip,
        userAgent,
      });
      if (created.motivo === "conta_ja_existe") return { ok: false, error: "conta_ja_existe" };
      if (created.motivo === "rate_limited") return { ok: false, error: "rate_limited" };
      if (created.motivo === "email_de_confirmacao_falhou") return { ok: false, error: "email_indisponivel" };
      return { ok: false, error: "signup_failed" };
    }

    await audit({
      action: "auth.signup_requested",
      metadata: { email_hash: hashEmail(parsed.data.email), via: "admin_convite" },
      requestId,
      ip,
      userAgent,
    });
    return { ok: true, sessao_ativa: created.sessao_ativa };
  }

  const supabase = await createClient();
  const { data, error } = await supabase.auth.signUp({
    email: parsed.data.email,
    password: parsed.data.password,
    options: {
      // See the corresponding comment in requestPasswordReset.ts: ?type=signup
      // survives the GoTrue redirect and distinguishes this flow from …
      emailRedirectTo: `${origin}/auth/confirm?type=signup`,
      // Validate the invitation again on the server even though it was validated
      // when the screen loaded:
      data: invitation
        ? {
            invite_token: invitation,
            full_name: (parsed.data as SignupWithInvitationInput).full_name,
          }
        : {
            org_name: (parsed.data as SignupInput).org_name,
            ...(selectedPlan ? { cobranca_plan_id: selectedPlan } : {}),
            ...hintMetadata(pistas),
          },
    },
  });

  if (error) {
    if (error.status === 429) return { ok: false, error: "rate_limited" };

    // Observed in production on 2026-09-10: someone whose access was revoked and who
    // received a new invitation lands here because they already have an account.
    const alreadyExists = /already\s*registered|already\s*exists/i.test(error.message);
    if (alreadyExists && invitation !== null) {
      await audit({
        action: "auth.signup_failed",
        metadata: {
          email_hash: hashEmail(parsed.data.email),
          reason: "conta_ja_existe_com_convite",
        },
        requestId,
        ip,
        userAgent,
      });
      return { ok: false, error: "conta_ja_existe" };
    }

    await audit({
      action: "auth.signup_failed",
      metadata: {
        email_hash: hashEmail(parsed.data.email),
        reason: error.message,
      },
      requestId,
      ip,
      userAgent,
    });
    // Observed on a v1.85.0 VPS: GoTrue without SMTP returns 500 "Error sending
    // confirmation email", and the screen said "Try again" — six times in …
    if (/error sending/i.test(error.message)) return { ok: false, error: "email_indisponivel" };
    return { ok: false, error: "signup_failed" };
  }

  await audit({
    action: "auth.signup_requested",
    actorUserId: data.user?.id ?? null,
    metadata: {
      email_hash: hashEmail(parsed.data.email),
      // identities=[] is the obfuscated response for an existing account; it does
      // not authorize recording intent on that person's behalf.
      ...(planoDaContratacao && (data.user?.identities?.length ?? 0) > 0
        ? { contratacao: createSubscriptionSignupIntent(data.user!.id, planoDaContratacao) }
        : {}),
    },
    requestId,
    ip,
    userAgent,
  });

  // `data.session` is the only reliable sign that the provider will not
  // send any email:
  return { ok: true, sessao_ativa: data.session !== null };
}
