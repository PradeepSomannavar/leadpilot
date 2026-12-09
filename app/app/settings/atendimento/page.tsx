/** Configurações → Distribuição de atendimento (issue #144). */
import { redirect } from "next/navigation";

import { SubpageHeader } from "@/components/settings/CabecalhoDaSubTela";
import { requireAuth, resolveActiveOrg } from "@/lib/auth/server";
import { DEFAULT_VISIBILITY_MODE, ROLE_RANK, type VisibilityMode } from "@/lib/auth/types";
import { routingConfigSchema } from "@/lib/schemas";
import { createClient } from "@/lib/supabase/server";
import { loadChannelRoutingSettings } from "@/lib/routing/channel-policies";
import { signatureConfig } from "@/lib/messaging/assinatura";
import { canManageCompany } from "@/lib/auth/pode-administrar-empresa";
import { customerRules, isPhoneForEmptyRecordEnabled, isProvidedNameEnabled, isDuplicateDetectionByNameEnabled } from "@/lib/schemas/settings";
import { SignatureForm } from "./_assinatura-form";
import { CustomerFromSale } from "./_clientePelaVenda";
import { ChannelRoutingForm } from "./_channels-form";
import { CustomerServiceForm } from "./_form";
import { EmptyRecordPhone } from "./_telefoneDeFichaVazia";
import { ProvidedName } from "./_nomeInformado";
import { DuplicatesByName } from "./_duplicadosPorNome";
import { SatisfactionSurvey } from "./_pesquisaDeSatisfacao";
import {
  closeExpiredRequests,
  readSatisfactionOption,
  satisfactionSummary,
  type SatisfactionSummary,
} from "@/lib/customer-service/satisfacao";
import { translate } from "@/lib/i18n/dicionario";
import { isModuleEnabled } from "@/lib/installation/modulos";
import { createAdminClient } from "@/lib/supabase/admin";

export const dynamic = "force-dynamic";

export default async function CustomerServiceSettingsPage() {
  const user = await requireAuth();
  const activeOrg = await resolveActiveOrg(user);
  if (!activeOrg) redirect("/app");
  if (!(user.is_platform_admin && !user.support) && ROLE_RANK[activeOrg.role] < ROLE_RANK.manager) {
    redirect("/403");
  }

  const supabase = await createClient();
  const { data } = await supabase
    .from("organizations")
    .select("settings")
    .eq("id", activeOrg.orgId)
    .maybeSingle();

  const settings = ((data?.settings as Record<string, unknown> | null) ?? {}) as {
    routing?: unknown;
    visibility_mode?: VisibilityMode;
    crm?: unknown;
  };
  // `.catch(...)`: config antiga ou corrompida no jsonb não pode derrubar a
  // tela que serve justamente para consertá-la.
  const routing = routingConfigSchema.catch(routingConfigSchema.parse({})).parse(settings.routing ?? {});
  const idioma = user.idioma;
  const channels = await loadChannelRoutingSettings(supabase, activeOrg.orgId);
  const assinatura = signatureConfig(settings);
  const assinaturaInicial = {
    humanos: assinatura.humanos,
    ia: assinatura.ia,
    nome_ia: assinatura.nomeIa,
    por_agente: assinatura.porAgente,
  };
  // #2593 — a opção lida pela MESMA régua que o servidor aplica
  // (`telefoneDeFichaVaziaLigado`):
  const telefoneDeFichaVazia = isPhoneForEmptyRecordEnabled({ crm: settings.crm });
  // #3644 — as duas chaves da regra da venda, lidas pela MESMA régua que o
  // nascimento do lead aplica (`regrasDeCliente`):
  const venda = customerRules({ crm: settings.crm });
  // #4138 — a sugestão de duplicado pelo nome, lida pela MESMA régua que a rota
  // da varredura aplica (`duplicadosPorNomeLigado`):
  const duplicadosPorNome = isDuplicateDetectionByNameEnabled({ crm: settings.crm });
  // #4023 — a pesquisa lida pela MESMA régua do encerramento
  // (`lerOpcaoDaSatisfacao`), e o resultado pela MESMA função da rota …
  const satisfacao = readSatisfactionOption(data?.settings);
  const admin = createAdminClient();
  let resumoDaPesquisa: SatisfactionSummary | null = null;
  try {
    await closeExpiredRequests(admin, activeOrg.orgId);
    resumoDaPesquisa = await satisfactionSummary(admin, {
      organizationId: activeOrg.orgId,
      de: new Date(Date.now() - 30 * 24 * 60 * 60 * 1000).toISOString(),
    });
  } catch {
    // A leitura falhou: `resumoDaPesquisa` fica `null` e o cartão diz "não foi
    // possível calcular" em vez de mostrar zero — e a tela, que serve para as
    // outras opções, continua de pé.
  }

  return (
    <div className="flex h-full flex-col gap-6 overflow-y-auto p-6">
      <SubpageHeader titulo={translate("Conversation distribution", idioma)} idioma={idioma}>
        <p className="max-w-2xl text-sm text-muted-foreground">
          {translate(
            "Who receives each new client, and what each agent sees. The two decisions go together: distributing without restricting leaves everyone seeing their colleague's portfolio; restricting without distributing leaves everyone's pipeline empty.",
            idioma,
          )}
        </p>
      </SubpageHeader>

      <CustomerServiceForm
        initial={{ ...routing, visibility_mode: settings.visibility_mode ?? DEFAULT_VISIBILITY_MODE }}
        setoresLigado={await isModuleEnabled(admin, "setores")}
      />
      <ChannelRoutingForm initial={channels} />
      <SignatureForm initial={assinaturaInicial} />
      <ProvidedName ligada={isProvidedNameEnabled({ crm: settings.crm })} idioma={idioma} podeMudar={canManageCompany(user, activeOrg)} />
      <EmptyRecordPhone
        ligada={telefoneDeFichaVazia}
        idioma={idioma}
        podeMudar={canManageCompany(user, activeOrg)}
      />
      <CustomerFromSale
        ligada={venda.pelaVenda}
        posVendaDias={venda.posVendaDias}
        idioma={idioma}
        podeMudar={canManageCompany(user, activeOrg)}
      />
      <DuplicatesByName
        ligada={duplicadosPorNome}
        idioma={idioma}
        podeMudar={canManageCompany(user, activeOrg)}
      />
      <SatisfactionSurvey
        ligada={satisfacao.ligado}
        janelaHoras={satisfacao.janela_horas}
        resumo={resumoDaPesquisa}
        idioma={idioma}
        podeMudar={canManageCompany(user, activeOrg)}
      />
    </div>
  );
}
