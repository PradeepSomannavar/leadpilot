import { redirect } from "next/navigation";

import { SubpageHeader } from "@/components/settings/SubScreenHeader";
import { requireAuth, resolveActiveOrg } from "@/lib/auth/server";
import { ROLE_RANK } from "@/lib/auth/types";
import { installationBranding } from "@/lib/branding/installation";
import { organizationBrandingFromSettings } from "@/lib/branding/organization";
import { resendAccountStatus } from "@/lib/email/organization-resend";
import { domainFromAddress } from "@/lib/email/sending-domain";
import { env } from "@/lib/env";
import { countryProfile } from "@/lib/legal/country-profile";
import { createAdminClient } from "@/lib/supabase/admin";
import { createClient } from "@/lib/supabase/server";
import { translate } from "@/lib/i18n/dicionario";

import { OrganizationBrandingForm } from "./_form";
import { SendingDomain } from "./_sending-domain";

export const metadata = { title: "Branding" };
export const dynamic = "force-dynamic";

export default async function OrganizationBrandingPage() {
  const user = await requireAuth();
  const activeOrg = await resolveActiveOrg(user);
  if (!activeOrg) redirect("/app");
  if (!(user.is_platform_admin && !user.support) && ROLE_RANK[activeOrg.role] < ROLE_RANK.admin) {
    redirect("/403");
  }

  const supabase = await createClient();
  const { data } = await supabase
    .from("organizations")
    .select("settings, country")
    .eq("id", activeOrg.orgId)
    .maybeSingle();

  const gravada = organizationBrandingFromSettings(data?.settings ?? null);
  const linha = await installationBranding();
  const idioma = user.idioma;
  const perfil = countryProfile(data?.country);
  let contaResend: Awaited<ReturnType<typeof resendAccountStatus>> = null;
  let contaIndisponivel = false;
  try { contaResend = await resendAccountStatus(createAdminClient(), activeOrg.orgId); }
  catch { contaIndisponivel = true; }
  const dominioDoRemetente = domainFromAddress(contaResend?.from_email);

  return (
    <div className="flex h-full flex-col gap-6 overflow-y-auto p-6">
      <SubpageHeader titulo={translate("Branding", idioma)} idioma={idioma}>
        <p className="max-w-2xl text-sm text-muted-foreground">
          {translate("The name and color your company shows to people working here.", idioma)}
        </p>
      </SubpageHeader>

      <OrganizationBrandingForm
        gravada={{
          app_name: gravada?.app_name ?? null,
          accent_hex: gravada?.accent_hex ?? null,
          accent_dark_hex: gravada?.accent_dark_hex ?? null,
          logo_path: gravada?.logo_path ?? null,
          logo_dark_path: gravada?.logo_dark_path ?? null,
          email_from_name: gravada?.email_from_name ?? null,
          email_reply_to: gravada?.email_reply_to ?? null,
        }}
        contaResend={{
          from_email: contaResend?.from_email ?? null,
          last4: contaResend?.api_key_last4 ?? null,
          indisponivel: contaIndisponivel,
        }}
        instalacao={{
          app_name: linha?.app_name ?? null,
          logo_url: linha?.logo_url ?? null,
          logo_path: linha?.logo_path ?? null,
          accent_hex: linha?.accent_hex ?? null,
          accent_dark_hex: linha?.accent_dark_hex ?? null,
        }}
        ambiente={{
          APP_NAME: env.APP_NAME,
          APP_LOGO_URL: env.APP_LOGO_URL,
          APP_ACCENT_HEX: env.APP_ACCENT_HEX,
        }}
        vocabulario={{
          lei: perfil.lei?.nome ?? null,
          rotuloNomeLegal: perfil.empresa.rotuloNomeLegal,
        }}
      />

      <SendingDomain key={dominioDoRemetente ?? "sem-conta"} dominioInicial={dominioDoRemetente} contaIndisponivel={contaIndisponivel} idioma={idioma} />
    </div>
  );
}
