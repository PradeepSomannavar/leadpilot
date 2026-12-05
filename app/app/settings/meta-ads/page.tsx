/**
 * Configurações → Meta Ads. Onde o token de LEITURA da conta de anúncios é
 * conectado.
 */
import { redirect } from "next/navigation";

import { CabecalhoDaSubTela } from "@/components/settings/CabecalhoDaSubTela";
import { requireAuth, resolveActiveOrg } from "@/lib/auth/server";
import { ROLE_RANK } from "@/lib/auth/types";
import { translate } from "@/lib/i18n/dicionario";
import { existeConexaoDeLeitura } from "@/lib/plataformas-de-anuncio/credenciais-de-leitura";
import { createAdminClient } from "@/lib/supabase/admin";

import { FormularioDeMetaAds } from "./_form";

export const metadata = { title: "Meta Ads" };
export const dynamic = "force-dynamic";

export default async function MetaAdsSettingsPage() {
  const user = await requireAuth();
  const activeOrg = await resolveActiveOrg(user);
  if (!activeOrg) redirect("/app");
  // Mesmo gate de `settings/conversoes`: o objeto é uma credencial da conta de
  // anúncios da empresa, ao lado de billing e API tokens na mesma prancheta.
  if (!(user.is_platform_admin && !user.support) && ROLE_RANK[activeOrg.role] < ROLE_RANK.admin) {
    redirect("/403");
  }

  const admin = createAdminClient();
  const conexao = await existeConexaoDeLeitura(admin, activeOrg.orgId, "meta_ads");

  const idioma = user.idioma;
  const t = (texto: string) => translate(texto, idioma);

  return (
    <div className="flex h-full flex-col gap-6 overflow-y-auto p-6">
      <CabecalhoDaSubTela titulo={t("Meta Ads")} idioma={idioma}>
        <p className="max-w-2xl text-sm text-muted-foreground">
          {t(
            "Connect an access token so the system can read your campaign performance and show it in Analytics › Meta Ads. This is a read-only connection: nothing is created, paused, or changed in your ad account.",
          )}
        </p>
      </CabecalhoDaSubTela>

      <div className="rounded-md border border-sky-500/40 bg-sky-500/10 p-4 text-sm">
        {/*
          A permissão exata está escrita aqui porque é o erro nº 1 desta
          integração: um token gerado sem `ads_read` conecta, salva, e só falha
          na hora de abrir a tabela — longe daqui, com uma mensagem que parece
          problema de outra coisa.
        */}
        {t(
          "The token needs the ads_read permission. Generate it on Meta for Developers, in your app account, and paste it below — it's stored encrypted and never shown again.",
        )}
      </div>

      <FormularioDeMetaAds
        conectada={conexao.conectada}
        contaPadrao={conexao.contaPadrao}
        idioma={idioma}
      />

      {conexao.conectada && (
        <p className="text-sm text-muted-foreground">
          {t(
            "To change only the default account, leave the token field blank — the saved token stays as is.",
          )}
        </p>
      )}
    </div>
  );
}
