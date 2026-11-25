"use server";

import { revalidatePath } from "next/cache";
import { redirect } from "next/navigation";
import { z } from "zod";

import { invalidarUsuario } from "@/lib/auth/cache-curto";
import { requireAuth, resolveActiveOrg } from "@/lib/auth/server";
import { createClient } from "@/lib/supabase/server";
import { ensureTenantForUser } from "@/lib/auth/provision";
import { decidirConviteDoSignup } from "@/lib/auth/convite-no-signup";
import { modoDeCadastro } from "@/lib/auth/politica-de-cadastro";
import { createRegistrationRequest, estadoDoPedido } from "@/lib/auth/registration-requests";
import { acessoFoiRevogado } from "@/lib/auth/vinculo-revogado";
import { organizationNameSchema } from "@/lib/auth/schemas";
import { audit } from "@/lib/audit";
import { authRateLimited, AUTH_LIMITS } from "@/lib/auth/rate-limit";

export type RecoverOrganizationResult =
  | { ok: true }
  | {
      ok: false;
      error:
        | "validation_error"
        | "rate_limited"
        | "invite_pending"
        | "somente_convite"
        | "provision_failed"
        | "access_revoked"
        | "pedido_recusado"
        | "plano_obrigatorio";
    };

/** A SECOND CHANCE AT FIRST ACCESS. */
/**
 * `planoId` (#2846): the plan chosen on this screen. This is the way out for
 * someone who arrived without a plan — a new Google account via /login, or a sign-up …
 */
export async function recoverOrganization(name: string, planoId?: string): Promise<RecoverOrganizationResult> {
  const parsed = organizationNameSchema.safeParse(name);
  if (!parsed.success) return { ok: false, error: "validation_error" };
  const plano = z.string().uuid().optional().safeParse(planoId || undefined);
  if (!plano.success) return { ok: false, error: "validation_error" };
  const withPlan = plano.data ? { cobranca_plan_id: plano.data } : {};

  const user = await requireAuth();
  const activeOrg = await resolveActiveOrg(user);
  if (activeOrg) redirect("/app");

  const supabase = await createClient();
  const {
    data: { user: authUser },
  } = await supabase.auth.getUser();
  if (!authUser) return { ok: false, error: "provision_failed" };

  // SOMEONE WHO LOST ACCESS IS NOT A NEW VISITOR. This action is for a
  // person whose provisioning FAILED on first access — not someone whose …
  if (await acessoFoiRevogado(authUser.id)) {
    void audit({
      action: "auth.signup_provision_recusado",
      actorUserId: authUser.id,
      metadata: { motivo: "acesso_revogado" },
    });
    return { ok: false, error: "access_revoked" };
  }

  const decisao = decidirConviteDoSignup(authUser);
  if (decisao.tipo !== "provisionar") {
    void audit({
      action: "auth.signup_provision_recusado",
      actorUserId: authUser.id,
      metadata: { motivo: decisao.tipo === "convite" ? "convite_pendente" : decisao.motivo },
    });
    return { ok: false, error: "invite_pending" };
  }

  // THE FOURTH ENTRY POINT was not in the original design; testing revealed it.
  const modo = await modoDeCadastro();
  if (modo === "so_convite") {
    void audit({
      action: "auth.signup_provision_recusado",
      actorUserId: authUser.id,
      metadata: { motivo: "somente_convite" },
    });
    return { ok: false, error: "somente_convite" };
  }

  if (await authRateLimited("org_recovery", authUser.id, AUTH_LIMITS.org_recovery)) {
    return { ok: false, error: "rate_limited" };
  }

  // WITH APPROVAL (migration 0383, scope of PR #714): this is the ONLY entry point
  // that creates a request — `/auth/confirm` and `/auth/callback` send users here in …
  if (modo === "com_aprovacao") {
    // Rejection is final. Without this guard, rejection would be cosmetic: users
    // could resubmit, since the index only prevents TWO pending requests.
    if ((await estadoDoPedido(authUser.id)) === "rejected") {
      return { ok: false, error: "pedido_recusado" };
    }
    try {
      // The company is only created on APPROVAL, which reads the plan from the
      // account (`decide.ts`): the user's own session saves the choice there.
      if (plano.data) {
        const { error: planError } = await supabase.auth.updateUser({ data: withPlan });
        invalidarUsuario(authUser.id); // #3696: session metadata goes into the short-lived cache
        if (planError) throw new Error(`order plan not saved: ${planError.message}`);
      }
      const request = await createRegistrationRequest(authUser.id, parsed.data);
      if (request.created) {
        void audit({
          action: "registration.requested",
          actorUserId: authUser.id,
          resourceType: "registration_request",
          resourceId: request.id,
        });
      }
    } catch (error) {
      void audit({
        action: "auth.signup_provision_recovery_failed",
        actorUserId: authUser.id,
        metadata: { reason: error instanceof Error ? error.message : String(error) },
      });
      return { ok: false, error: "provision_failed" };
    }
    revalidatePath("/get-started");
    redirect("/get-started");
  }

  try {
    const provisioned = await ensureTenantForUser(
      {
        id: authUser.id,
        email: authUser.email,
        user_metadata: { ...authUser.user_metadata, org_name: parsed.data, ...withPlan },
      },
      { source: "recovery" },
    );
    if (!provisioned.organizationId) return { ok: false, error: "provision_failed" };
  } catch (error) {
    const reason = error instanceof Error ? error.message : String(error);
    void audit({
      action: "auth.signup_provision_recovery_failed",
      actorUserId: authUser.id,
      metadata: { reason },
    });
    // The user can recover from the trigger rejection (0679) on this screen by choosing a plan.
    return { ok: false, error: reason.includes("plano_obrigatorio") ? "plano_obrigatorio" : "provision_failed" };
  }

  revalidatePath("/app");
  redirect("/onboarding/welcome");
}
