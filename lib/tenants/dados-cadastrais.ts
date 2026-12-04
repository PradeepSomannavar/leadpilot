import { invalidateOrganization } from "@/lib/auth/cache-curto";
import { paisesOferecidos } from "@/lib/legal/perfil-do-pais";
import type { TenantInput } from "@/lib/schemas/settings";
import type { createAdminClient } from "@/lib/supabase/admin";

export type ResultadoDaGravacao = { ok: true } | { ok: false; erro: string };

export async function gravarDadosCadastrais(
  admin: ReturnType<typeof createAdminClient>,
  orgId: string,
  data: TenantInput,
): Promise<ResultadoDaGravacao> {
  const countryLocal = data.country ?? null;
  if (countryLocal !== null && !paisesOferecidos().some((p) => p.codigo === countryLocal)) {
    return { ok: false, erro: `Country without a reviewed profile: ${countryLocal}` };
  }

  const { error } = await admin
    .from("organizations")
    .update({
      display_name: data.display_name,
      legal_name: data.legal_name,
      cnpj: data.cnpj ?? null,
      country: countryLocal,
      timezone: data.timezone,
      locale: data.locale,
      currency: data.currency,
      media_retention_days: data.media_retention_days,
      media_retention_enforced: data.media_retention_enforced,
      dpo_email: data.dpo_email ?? null,
      privacy_policy_url: data.privacy_policy_url ?? null,
    })
    .eq("id", orgId);
  invalidateOrganization(orgId);
  if (error) {
    if (error.code === "23505") return { ok: false, erro: "cnpj_em_uso" };
    return { ok: false, erro: error.message };
  }
  return { ok: true };
}
