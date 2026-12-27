import { redirect } from "next/navigation";
import { requireAuth, resolveActiveOrg } from "@/lib/auth/server";
import { loadOnboardingState } from "@/app/actions/onboarding/_shared";
import { nextStep } from "@/lib/onboarding/steps";
import { env } from "@/lib/env";

export const dynamic = "force-dynamic";

export default async function OnboardingIndex() {
  const user = await requireAuth();
  const activeOrg = await resolveActiveOrg(user);
  if (!activeOrg) redirect("/get-started");

  const { state, onboardedAt } = await loadOnboardingState(activeOrg.orgId);
  if (onboardedAt) redirect("/app/inbox");

  const passo = nextStep(state, { lojaLigada: env.NUVEMSHOP_ENABLED });
  redirect(passo ? `/onboarding/${passo.segmento}` : "/onboarding/done");
}
