/**
 * Shared helpers for onboarding Server Actions: resolve auth + active org +
 * admin client (we use service-role here because we do narrow targeted …
 */
import { invalidarOrg } from "@/lib/auth/cache-curto";
import { permanentAccessError, supportWriteError } from "@/lib/impersonate/support";
import { loadAuthUser, resolveActiveOrg } from "@/lib/auth/server";
import { createAdminClient } from "@/lib/supabase/admin";
import { ehOperante } from "@/lib/organizacao/operante";
import { redirect } from "next/navigation";
import type { OnboardingState } from "@/lib/schemas/onboarding";

export class OnboardingError extends Error {
  constructor(
    public readonly code:
      | "auth_required"
      | "no_active_org"
      | "forbidden"
      | "not_found"
      | "db_error"
      | "org_ja_configurada",
    message: string,
  ) {
    super(message);
    this.name = "OnboardingError";
  }
}

export interface OnboardingCtx {
  userId: string;
  orgId: string;
  orgName: string;
  role: string;
  fullName: string | null;
  email: string;
}

export async function requireOnboardingCtx(orgIdDaAba?: string): Promise<OnboardingCtx> {
  const user = await loadAuthUser();
  if (!user) throw new OnboardingError("auth_required", "Auth required.");
  if (supportWriteError(user.support)) throw new OnboardingError("forbidden", "Read-only or closed follow-up.");
  // `sendOnboardingInvites` emite convite pelo client de serviço, e o bloqueio de
  // acesso permanente não pode depender de caminho de rota, que Server Action …
  const acessoPermanente = permanentAccessError(user.support);
  if (acessoPermanente) throw new OnboardingError("forbidden", acessoPermanente);

  // A aba de boas-vindas foi aberta para UMA organização. Trocar de org ativa
  // em outra aba (o cookie `active_org`) NÃO pode redirecionar este submit …
  if (orgIdDaAba) {
    const membro = user.organizations.find((o) => o.organization_id === orgIdDaAba);
    if (membro) {
      // A mesma régua do `resolveActiveOrg`: org não operante não recebe
      // escrita — este caminho não passa por ele, então repete o portão.
      if (!ehOperante(membro.org_status)) redirect("/account-suspended");
      return {
        userId: user.id,
        orgId: membro.organization_id,
        orgName: membro.organization_name,
        role: membro.role,
        fullName: user.full_name,
        email: user.email,
      };
    }
    // Acompanhamento (suporte) não tem membership e cairia aqui — mas o layout
    // do onboarding já expulsa essas sessões (`app/onboarding/layout.tsx` …
    throw new OnboardingError("forbidden", "The organization in this tab is no longer among your memberships.");
  }

  const activeOrg = await resolveActiveOrg(user);
  if (!activeOrg) throw new OnboardingError("no_active_org", "No active organization.");
  return {
    userId: user.id,
    orgId: activeOrg.orgId,
    orgName: activeOrg.name,
    role: activeOrg.role,
    fullName: user.full_name,
    email: user.email,
  };
}

export async function loadOnboardingState(orgId: string): Promise<{
  state: OnboardingState;
  onboardedAt: string | null;
}> {
  const admin = createAdminClient();
  const { data, error } = await admin
    .from("organizations")
    .select("onboarding_state, onboarded_at")
    .eq("id", orgId)
    .maybeSingle();
  if (error) throw new OnboardingError("db_error", error.message);
  if (!data) throw new OnboardingError("not_found", "Organization not found.");
  return {
    state: (data.onboarding_state as OnboardingState | null) ?? {},
    onboardedAt: (data.onboarded_at as string | null) ?? null,
  };
}

export async function patchOnboardingState(
  orgId: string,
  patch: Partial<OnboardingState>,
  extra?: { display_name?: string; timezone?: string },
  /**
   * `soNoWizard`: grava só se a organização ainda NÃO terminou o onboarding
   * e recusa com `org_ja_configurada` caso contrário.
   */
  opcoes?: { soNoWizard?: boolean },
): Promise<void> {
  const admin = createAdminClient();
  const { state } = await loadOnboardingState(orgId);
  // #3696: nome e fuso da empresa viajam no snapshot de cada membro; o cabeçalho
  // do passo seguinte lê dali. `finally`: a escrita condicional abaixo tem três saídas.
  try {
    await gravarPatchDoOnboarding(admin, orgId, state, patch, extra, opcoes);
  } finally {
    invalidarOrg(orgId);
  }
}

async function gravarPatchDoOnboarding(
  admin: ReturnType<typeof createAdminClient>,
  orgId: string,
  state: OnboardingState,
  patch: Partial<OnboardingState>,
  extra: { display_name?: string; timezone?: string } | undefined,
  opcoes: { soNoWizard?: boolean } | undefined,
): Promise<void> {
  const merged: OnboardingState = { ...state, ...patch };
  const update: Record<string, unknown> = { onboarding_state: merged };
  if (extra?.display_name) update.display_name = extra.display_name;
  if (extra?.timezone) update.timezone = extra.timezone;
  if (!opcoes?.soNoWizard) {
    const { error } = await admin.from("organizations").update(update).eq("id", orgId);
    if (error) throw new OnboardingError("db_error", error.message);
    return;
  }
  // #2113: a aba de boas-vindas pode ficar aberta enquanto o onboarding é
  // concluído em OUTRA aba.
  const { data, error } = await admin
    .from("organizations")
    .update(update)
    .eq("id", orgId)
    .is("onboarded_at", null)
    .select("id");
  if (error) throw new OnboardingError("db_error", error.message);
  // Com `.select("id")` o contrato do PostgREST é um ARRAY de linhas afetadas:
  if (Array.isArray(data) && data.length === 0) {
    throw new OnboardingError("org_ja_configurada", "Organization already set up.");
  }
}
