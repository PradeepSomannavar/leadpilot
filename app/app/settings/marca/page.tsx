/**
 * Configurações → Marca. A tela onde o admin de UMA organização troca o nome e a
 * cor que a empresa dele mostra dentro do sistema.
 */
import { redirect } from "next/navigation";

import { CabecalhoDaSubTela } from "@/components/settings/CabecalhoDaSubTela";
import { requireAuth, resolveActiveOrg } from "@/lib/auth/server";
import { ROLE_RANK } from "@/lib/auth/types";
import { installationBranding } from "@/lib/branding/instalacao";
import { organizationBrandingFromSettings } from "@/lib/branding/organizacao";
import { resendAccountStatus } from "@/lib/email/resend-da-organizacao";
import { domainFromAddress } from "@/lib/email/dominio-de-envio";
import { env } from "@/lib/env";
import { countryProfile } from "@/lib/legal/perfil-do-pais";
import { createAdminClient } from "@/lib/supabase/admin";
import { createClient } from "@/lib/supabase/server";
import { translate } from "@/lib/i18n/dicionario";

import { FormularioDaMarcaDaOrganizacao } from "./_form";
import { DominioDeEnvio } from "./_dominio-de-envio";

export const metadata = { title: "Branding" };
export const dynamic = "force-dynamic";

export default async function MarcaDaOrganizacaoPage() {
  const user = await requireAuth();
  const activeOrg = await resolveActiveOrg(user);
  if (!activeOrg) redirect("/app");
  if (!(user.is_platform_admin && !user.support) && ROLE_RANK[activeOrg.role] < ROLE_RANK.admin) {
    redirect("/403");
  }

  // Client de SESSÃO para LER, igual às telas irmãs: a leitura de `organizations`
  // é permitida a membro pela RLS, e usar o admin client aqui seria contornar a …
  const supabase = await createClient();
  const { data } = await supabase
    .from("organizations")
    .select("settings, country")
    .eq("id", activeOrg.orgId)
    .maybeSingle();

  const gravada = organizationBrandingFromSettings(data?.settings ?? null);
  const linha = await installationBranding();
  const idioma = user.idioma;
  // O vocabulário da EMPRESA no país (#2503): a dica do relatório nomeia o
  // campo do cadastro e a lei, e os dois mudam com o país.
  const perfil = countryProfile(data?.country);
  // A CONTA Resend conectada (#3287, fatia da conta própria). A tabela tem RLS
  // SEM policy (a chave é segredo), então só o admin client lê — e ele lê SÓ as …
  let contaResend: Awaited<ReturnType<typeof resendAccountStatus>> = null;
  let contaIndisponivel = false;
  try { contaResend = await resendAccountStatus(createAdminClient(), activeOrg.orgId); }
  catch { contaIndisponivel = true; }
  // Reply-To pode apontar a outra empresa; quem envia é o From da conta.
  const dominioDoRemetente = domainFromAddress(contaResend?.from_email);

  return (
    <div className="flex h-full flex-col gap-6 overflow-y-auto p-6">
      <CabecalhoDaSubTela titulo={translate("Branding", idioma)} idioma={idioma}>
        <p className="max-w-2xl text-sm text-muted-foreground">
          {translate("The name and color your company shows to people working here.", idioma)}
        </p>
      </CabecalhoDaSubTela>

      <FormularioDaMarcaDaOrganizacao
        gravada={{
          app_name: gravada?.app_name ?? null,
          accent_hex: gravada?.accent_hex ?? null,
          accent_dark_hex: gravada?.accent_dark_hex ?? null,
          // O CAMINHO no bucket, não a URL: quem converte é `logoDaCamada`, do
          // lado do navegador, com a base do Storage injetada em runtime.
          logo_path: gravada?.logo_path ?? null,
          logo_dark_path: gravada?.logo_dark_path ?? null,
          // O remetente da AUTOMAÇÃO (#3287, fatia 1): os dois campos que a tela
          // grava junto da marca e lê de volta para preencher os inputs.
          email_from_name: gravada?.email_from_name ?? null,
          email_reply_to: gravada?.email_reply_to ?? null,
        }}
        // A conta Resend conectada (#3287): só o endereço e os 4 últimos da
        // chave — a chave em claro NUNCA atravessa esta fronteira.
        contaResend={{
          from_email: contaResend?.from_email ?? null,
          last4: contaResend?.api_key_last4 ?? null,
          indisponivel: contaIndisponivel,
        }}
        // As DUAS camadas de baixo descem para o formulário, e não uma resolução
        // já pronta:
        instalacao={{
          app_name: linha?.app_name ?? null,
          logo_url: linha?.logo_url ?? null,
          logo_path: linha?.logo_path ?? null,
          accent_hex: linha?.accent_hex ?? null,
          accent_dark_hex: linha?.accent_dark_hex ?? null,
        }}
        // Só os três campos de marca do ambiente, nunca o objeto `env` inteiro:
        ambiente={{
          APP_NAME: env.APP_NAME,
          APP_LOGO_URL: env.APP_LOGO_URL,
          APP_ACCENT_HEX: env.APP_ACCENT_HEX,
        }}
        // O vocabulário do país desce resolvido a STRING (funções do perfil não
        // atravessam a fronteira para o navegador):
        vocabulario={{
          // `null` = país sem citação revisada: a dica sai sem citar lei
          // (issue #2344) — afirmar LGPD aí seria a citação errada.
          lei: perfil.lei?.nome ?? null,
          rotuloNomeLegal: perfil.empresa.rotuloNomeLegal,
        }}
      />

      <DominioDeEnvio key={dominioDoRemetente ?? "sem-conta"} dominioInicial={dominioDoRemetente} contaIndisponivel={contaIndisponivel} idioma={idioma} />
    </div>
  );
}
