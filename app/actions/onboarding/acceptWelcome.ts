"use server";

/**
 * Server Action: completes the welcome step. Updates `display_name`/`timezone`
 * on the org and stamps `onboarding_state.welcome` with accepted_at + meta.
 */
import { redirect } from "next/navigation";
import { revalidatePath } from "next/cache";
import { z } from "zod";

import { audit } from "@/lib/audit";
import { welcomeSchema } from "@/lib/schemas/onboarding";
import { requireOnboardingCtx, patchOnboardingState, OnboardingError } from "./_shared";

export type AcceptWelcomeResult =
  | { ok: true }
  | {
      ok: false;
      error:
        | "auth_required"
        | "no_active_org"
        | "forbidden"
        | "invalid_input"
        | "db_error"
        | "organization_changed";
      details?: unknown;
    };

export async function acceptWelcome(formData: FormData): Promise<AcceptWelcomeResult> {
  // The welcome tab was opened for ONE organization; this submission must
  // target it even if the active organization changed in another tab.
  const tabOrgId = String(formData.get("organization_id") ?? "").trim() || undefined;

  if (!tabOrgId || !z.string().uuid().safeParse(tabOrgId).success)
    return { ok: false, error: "organization_changed" };

  let ctx;
  try {
    ctx = await requireOnboardingCtx(tabOrgId);
  } catch (err) {
    if (err instanceof OnboardingError) return { ok: false, error: err.code as never };
    throw err;
  }

  if (ctx.orgId !== tabOrgId) return { ok: false, error: "organization_changed" };

  const raw = {
    display_name: String(formData.get("display_name") ?? "").trim(),
    o_que_faz: String(formData.get("o_que_faz") ?? "").trim() || undefined,
    timezone: String(formData.get("timezone") ?? "America/Sao_Paulo"),
    accepted_terms_at: new Date().toISOString(),
  };

  let input;
  try {
    input = welcomeSchema.parse(raw);
  } catch (err) {
    if (err instanceof z.ZodError) {
      return { ok: false, error: "invalid_input", details: err.flatten() };
    }
    throw err;
  }

  try {
    await patchOnboardingState(
      ctx.orgId,
      {
        welcome: {
          accepted_at: input.accepted_terms_at ?? new Date().toISOString(),
          timezone: input.timezone,
          display_name: input.display_name,
          ...(input.o_que_faz ? { o_que_faz: input.o_que_faz } : {}),
        },
      },
      { display_name: input.display_name, timezone: input.timezone },
      { soNoWizard: true },
    );
  } catch (err) {
    if (err instanceof OnboardingError) {
      // #2146: the rejection is correct — the organization already finished the
      // wizard in ANOTHER tab, so nothing can be saved. Only the screen was wrong.
      if (err.code === "org_ja_configurada") redirect("/app/inbox");
      return { ok: false, error: "db_error", details: err.message };
    }
    throw err;
  }

  // OBSERVED while walking through the wizard: the header kept saying "Minha Empresa"
  // (the name left by the installer) for ALL remaining onboarding steps, even …
  revalidatePath("/onboarding", "layout");

  await audit({
    action: "onboarding.welcome_completed",
    actorUserId: ctx.userId,
    organizationId: ctx.orgId,
    resourceType: "organization",
    resourceId: ctx.orgId,
    // The business sector does NOT go into the audit log: it is free text entered by
    // the owner, and the log is append-only with 5-year retention — LGPD anonymization cannot …
    metadata: { display_name: input.display_name, timezone: input.timezone },
  });

  redirect("/onboarding");
}
