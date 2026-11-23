"use server";

/** ENABLE OR DISABLE TWO-STEP VERIFICATION — for the account and the company. */
import { supportWriteError } from "@/lib/impersonate/support";
import { revalidatePath } from "next/cache";

import { audit } from "@/lib/audit";
import { loadAuthUser, resolveActiveOrg, sessionAal, isMfaEnrolled, mfaEmDivida } from "@/lib/auth/server";
import { esquecerDispositivosConfiaveis } from "@/lib/auth/dispositivo-confiavel";
import { invalidarUsuario } from "@/lib/auth/cache-curto";
import {
  empresaExigeMfa,
  exigeCadastroDeMfa,
  papelMinimoValido,
  politicaDaEmpresa,
  type PapelMinimoDeMfa,
} from "@/lib/auth/politica-mfa";
import { createClient } from "@/lib/supabase/server";
import { createAdminClient } from "@/lib/supabase/admin";

export type ResultadoDaPolitica =
  | { ok: true }
  /** `provarCodigo`: the session needs the code NOW (e.g., after login on a trusted device). */
  | { ok: false; erro: string; provarCodigo?: true };

/** What Security sends: the minimum role and grace period together. */
export interface AlvoDaPoliticaDeMfa {
  minRole: PapelMinimoDeMfa;
  /** 0..30 days. `0` means immediate blocking, the current behavior. */
  graceDays: number;
}

/**
 * The company starts (or stops) requiring verification — for WHOM, and with
 * HOW MANY DAYS of grace (#1533).
 */
export async function definirExigenciaDeMfa(
  target: AlvoDaPoliticaDeMfa | boolean,
): Promise<ResultadoDaPolitica> {
  const user = await loadAuthUser();
  if (!user) return { ok: false, erro: "Your session expired. Sign in again." };
  if (supportWriteError(user.support)) return { ok: false, erro: "Read-only or closed follow-up." };
  const org = await resolveActiveOrg(user);
  if (!org) return { ok: false, erro: "No active company." };

  if (org.role !== "admin") {
    return { ok: false, erro: "Only an administrator can change this rule." };
  }
  // After the role check: only users who pass it are asked for the second factor.
  if (await mfaEmDivida()) {
    return { ok: false, erro: "Confirm two-step verification in this session." };
  }

  // `boolean` is still accepted: it was this action's old signature, and
  // the legacy read (`mfa_required` without `min_role`) means precisely that …
  const body = typeof target === "object" && target !== null ? target : null;
  if (body === null && typeof target !== "boolean") return { ok: false, erro: "Invalid minimum role." };
  const minRole = body ? papelMinimoValido(body.minRole) : target === true ? "admin" : "none";
  if (minRole === null) return { ok: false, erro: "Invalid minimum role." };
  const graceDays = body ? body.graceDays : 0;
  if (!Number.isInteger(graceDays) || graceDays < 0 || graceDays > 30) {
    return { ok: false, erro: "Invalid grace period: use 0 to 30 days." };
  }

  const admin = createAdminClient();
  const { data: current, error: readError } = await admin
    .from("organizations")
    .select("settings")
    .eq("id", org.orgId)
    .maybeSingle();
  if (readError) return { ok: false, erro: "I couldn't read the setting right now." };

  // `settings` is shared, unstructured jsonb (it also stores the AI provider):
  // read, merge, and write to preserve unrelated settings.
  const settings = (current?.settings ?? {}) as Record<string, unknown>;
  const security = (settings.security ?? {}) as Record<string, unknown>;

  // Resolve the current value just as the RULE does: use the new key, or
  // fall back to the legacy boolean (absent = `none`).
  const cfg = politicaDaEmpresa(settings);
  const currentRole = cfg.papelMinimo ?? (empresaExigeMfa(settings) ? "admin" : "none");
  if (currentRole === minRole && cfg.diasDeCarencia === graceDays) {
    // Nothing changed: no write and no audit. An audit entry saying the policy
    // "changed" to the same value is noise that teaches readers not to trust …
    return { ok: true };
  }

  const next = {
    ...settings,
    security: {
      ...security,
      mfa_required: minRole !== "none",
      mfa_required_min_role: minRole,
      mfa_grace_days: graceDays,
      mfa_policy_changed_at: new Date().toISOString(),
    },
  };

  const { error } = await admin.from("organizations").update({ settings: next }).eq("id", org.orgId);
  if (error) return { ok: false, erro: "I couldn't save that change right now." };

  // Audit the change with the PREVIOUS and NEW values — the issue's acceptance
  // criterion.
  await audit({
    action: minRole !== "none" ? "security.mfa_exigida" : "security.mfa_dispensada",
    actorUserId: user.id,
    organizationId: org.orgId,
    resourceType: "organization",
    resourceId: org.orgId,
    metadata: {
      papel_minimo_anterior: currentRole,
      papel_minimo_novo: minRole,
      dias_de_carencia_anterior: cfg.diasDeCarencia,
      dias_de_carencia_novo: graceDays,
    },
  });

  // The guard lives in the server-side app layout: without invalidation, the
  // change would only appear at the next full reload.
  revalidatePath("/app", "layout");
  return { ok: true };
}

/** Turns off verification for the user's OWN account by removing the factors. */
export async function desativarMfaDaConta(): Promise<ResultadoDaPolitica> {
  const user = await loadAuthUser();
  if (!user) return { ok: false, erro: "Your session expired. Sign in again." };
  if (supportWriteError(user.support)) return { ok: false, erro: "Read-only or closed follow-up." };
  const org = await resolveActiveOrg(user);

  if (!(await isMfaEnrolled())) return { ok: true };

  const admin = createAdminClient();

  let platformRequiresMfa: boolean | null = null;
  if (user.is_platform_admin) {
    const { data } = await admin
      .from("platform_admins")
      .select("mfa_required")
      .eq("user_id", user.id)
      .is("revoked_at", null)
      .maybeSingle();
    platformRequiresMfa = (data?.mfa_required as boolean | undefined) ?? null;
  }

  let companyRequiresMfa = false;
  let minimumRole: PapelMinimoDeMfa | null = null;
  if (org) {
    const { data } = await admin
      .from("organizations")
      .select("settings")
      .eq("id", org.orgId)
      .maybeSingle();
    companyRequiresMfa = empresaExigeMfa(data?.settings);
    // Same new rule as the guard: with `mfa_required_min_role`, an agent can
    // already be required to use MFA and cannot disable their own factor — otherwise the grace period …
    minimumRole = politicaDaEmpresa(data?.settings).papelMinimo;
  }

  if (
    exigeCadastroDeMfa({
      role: org?.role,
      isPlatformAdmin: user.is_platform_admin,
      plataformaExige: platformRequiresMfa,
      empresaExige: companyRequiresMfa,
      papelMinimo: minimumRole,
    })
  ) {
    return {
      ok: false,
      erro: "Two-step verification is required for you in this company. Turn off the rule first.",
    };
  }

  if ((await sessionAal()) !== "aal2") {
    return {
      ok: false,
      erro: "Enter the 6-digit code before turning off verification.",
      provarCodigo: true,
    };
  }

  const supabase = await createClient();
  const { data: factors } = await supabase.auth.mfa.listFactors();
  for (const f of factors?.all ?? []) {
    if (f.factor_type !== "totp") continue;
    const { error } = await supabase.auth.mfa.unenroll({ factorId: f.id });
    if (error) return { ok: false, erro: "I couldn't remove verification right now." };
  }
  invalidarUsuario(user.id);
  // Trust is useless without a factor. If the user ever re-enables verification,
  // no old browser should silently become exempt again.
  await esquecerDispositivosConfiaveis(user.id);

  await audit({
    action: "security.mfa_desativada",
    actorUserId: user.id,
    organizationId: org?.orgId ?? null,
    resourceType: "user",
    resourceId: user.id,
  });

  revalidatePath("/app", "layout");
  return { ok: true };
}
