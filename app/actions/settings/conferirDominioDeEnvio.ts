"use server";

import { loadAuthUser, mfaEmDivida, resolveActiveOrg } from "@/lib/auth/server";
import { podeAdministrarEmpresa } from "@/lib/auth/pode-administrar-empresa";
import { supportWriteError } from "@/lib/impersonate/support";
import { conferirDominioDeEnvio as conferirNoDns } from "@/lib/email/dominio-de-envio-dns";
import {
  carregarContaResend,
  dominioOficialDaContaResend,
} from "@/lib/email/resend-da-organizacao";
import type { DiagnosticoDoDominioDeEnvio } from "@/lib/email/dominio-de-envio";
import { createAdminClient } from "@/lib/supabase/admin";
import { logger } from "@/lib/logger";

type ProviderFailure = Exclude<
  Awaited<ReturnType<typeof dominioOficialDaContaResend>>,
  { ok: true }
>["motivo"];
export type ResultadoDaConferenciaDoDominio =
  | { ok: true; diagnostico: DiagnosticoDoDominioDeEnvio }
  | {
      ok: false;
      error:
        | "unauthenticated"
        | "forbidden_tenant"
        | "forbidden_role"
        | "mfa_required"
        | "conta_nao_conectada"
        | "conta_indisponivel"
        | "dominio_invalido"
        | ProviderFailure;
    };

/** Accepts neither a domain nor a tenant from the browser: checks the connected account's current From address. */
export async function conferirDominioDeEnvio(): Promise<ResultadoDaConferenciaDoDominio> {
  const user = await loadAuthUser();
  if (!user) return { ok: false, error: "unauthenticated" };
  if (supportWriteError(user.support)) return { ok: false, error: "forbidden_role" };
  const org = await resolveActiveOrg(user);
  if (!org) return { ok: false, error: "forbidden_tenant" };
  if (!podeAdministrarEmpresa(user, org)) return { ok: false, error: "forbidden_role" };
  if (await mfaEmDivida()) return { ok: false, error: "mfa_required" };

  let account;
  try {
    account = await carregarContaResend(createAdminClient(), org.orgId);
  } catch {
    return { ok: false, error: "conta_indisponivel" };
  }
  if (!account) return { ok: false, error: "conta_nao_conectada" };
  try {
    const official = await dominioOficialDaContaResend(account);
    if (!official.ok) return { ok: false, error: official.motivo };
    const verification = await conferirNoDns(official.dominio);
    return verification.ok ? verification : { ok: false, error: verification.motivo };
  } catch {
    // Neither the key nor the raw transport message goes into the audit trail.
    logger.error("[dominio-de-envio] consulta indisponível", { organization_id: org.orgId });
    return { ok: false, error: "consulta_indisponivel" };
  }
}
