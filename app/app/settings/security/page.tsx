import {
  requireAuth,
  isMfaEnrolled,
  resolveActiveOrg,
  mfaRequirement,
} from "@/lib/auth/server";
import { CabecalhoDaSubTela } from "@/components/settings/CabecalhoDaSubTela";
import { createAdminClient } from "@/lib/supabase/admin";
import { companyRequiresMfa, companyPolicy, type MinimumMfaRole } from "@/lib/auth/politica-mfa";
import { listTrustedDevices } from "@/lib/auth/dispositivo-confiavel";
import { SecurityClient } from "./_client";
import { translate } from "@/lib/i18n/dicionario";

export const dynamic = "force-dynamic";

/**
 * SEGURANÇA — e, desde esta rodada, o lugar ONDE a verificação em duas etapas
 * se liga e se desliga.
 */
export default async function SecurityPage() {
  const user = await requireAuth();
  const org = await resolveActiveOrg(user);
  const enrolled = await isMfaEnrolled();
  const dispositivos = enrolled ? await listTrustedDevices(user.id) : [];
  // Quem tem a verificação ligada e nenhum código de recuperação por usar fica
  // sem saída se perder o celular — e é o estado de todo mundo depois da 0759 …
  let semCodigos = false;
  if (enrolled) {
    const { count, error } = await createAdminClient()
      .from("user_recovery_codes")
      .select("id", { count: "exact", head: true })
      .eq("user_id", user.id)
      .is("used_at", null);
    semCodigos = !error && count === 0;
  }

  let papelMinimo: MinimumMfaRole = "none";
  let diasDeCarencia = 0;
  if (org) {
    const { data } = await createAdminClient()
      .from("organizations")
      .select("settings")
      .eq("id", org.orgId)
      .maybeSingle();
    const cfg = companyPolicy(data?.settings);
    // O fallback legado mora aqui, e não na leitura: `mfa_required:
    papelMinimo = cfg.papelMinimo ?? (companyRequiresMfa(data?.settings) ? "admin" : "none");
    diasDeCarencia = cfg.diasDeCarencia;
  }

  // A mesma função que o layout usa para decidir o bloqueio — a tela não pode
  // ter uma segunda noção de "é obrigatório", ou ofereceria desligar o que o …
  const exigencia = await mfaRequirement(org?.role, user.is_platform_admin, user.id, org?.orgId);
  const obrigatorio = exigencia.exige;
  const idioma = user.idioma;

  return (
    <div className="flex h-full flex-col gap-6 p-6">
      <CabecalhoDaSubTela titulo={translate("Security", idioma)} idioma={idioma}>
        <p className="text-sm text-muted-foreground">
          {translate(
            "Your account's two-step verification, recovery codes, and open sessions.",
            idioma,
          )}
        </p>
      </CabecalhoDaSubTela>

      <SecurityClient
        mfaEnrolled={enrolled}
        obrigatorio={obrigatorio}
        podeExigirDaEquipe={org?.role === "admin"}
        papelMinimo={papelMinimo}
        diasDeCarencia={diasDeCarencia}
        dispositivos={dispositivos}
        semCodigos={semCodigos}
      />
    </div>
  );
}
