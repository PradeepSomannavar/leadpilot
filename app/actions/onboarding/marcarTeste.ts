"use server";

/** Server Actions for the "Watch it handle customer service" step. */
import { redirect } from "next/navigation";

import { audit } from "@/lib/audit";
import { requireOnboardingCtx, patchOnboardingState } from "./_shared";

export async function marcarTesteFeito(didRespond: boolean): Promise<void> {
  const ctx = await requireOnboardingCtx();
  await patchOnboardingState(ctx.orgId, { teste: { respondeu: didRespond } });
  await audit({
    action: "onboarding.agente_testado",
    actorUserId: ctx.userId,
    organizationId: ctx.orgId,
    metadata: { respondeu: didRespond },
  });
  redirect("/onboarding");
}

export async function pularTeste(): Promise<void> {
  const ctx = await requireOnboardingCtx();
  await patchOnboardingState(ctx.orgId, { teste: { skipped: true } });
  await audit({
    action: "onboarding.agente_teste_pulado",
    actorUserId: ctx.userId,
    organizationId: ctx.orgId,
  });
  redirect("/onboarding");
}
