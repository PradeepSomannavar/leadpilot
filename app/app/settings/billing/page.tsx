import { redirect } from "next/navigation";

import { CabecalhoDaSubTela } from "@/components/settings/CabecalhoDaSubTela";
import { requireAuth, resolveActiveOrg } from "@/lib/auth/server";
import { ROLE_RANK } from "@/lib/auth/types";
import { supportEmail } from "@/lib/branding/saida";
import { Card } from "@/components/ui/card";
import { AcoesDaAssinatura } from "@/components/cobranca/AcoesDaAssinatura";
import { PainelDaAssinatura } from "@/components/cobranca/PainelDaAssinatura";
import { readSubscriptionDashboard } from "@/lib/cobranca/painel";
import { translate } from "@/lib/i18n/dicionario";
import { isModuleEnabled } from "@/lib/instalacao/modulos";
import { createAdminClient } from "@/lib/supabase/admin";

export const dynamic = "force-dynamic";

/**
 * A tela de dinheiro entregava o nosso contato ao cliente do revendedor, e ela
 * tem porta de 1ª classe no menu.
 */
export default async function BillingPage({ searchParams }: { searchParams: Promise<{ voltou?: string }> }) {
  // spec 13 §4: billing é admin-only (viewer/agent/manager = none).
  const user = await requireAuth();
  const activeOrg = await resolveActiveOrg(user);
  if (!activeOrg || ROLE_RANK[activeOrg.role] < ROLE_RANK.admin) {
    redirect("/403");
  }
  const idioma = user.idioma;
  const admin = createAdminClient();
  const painel = (await isModuleEnabled(admin, "cobranca"))
    ? await readSubscriptionDashboard(admin, activeOrg.orgId)
    : null;
  const suporte = painel ? null : await supportEmail();
  return (
    <div className="flex h-full flex-col gap-6 p-6">
      {/* Mesmo nome do item de menu (catalogo.ts), ligada ou não. */}
      <CabecalhoDaSubTela titulo={translate("Plan and billing", idioma)} idioma={idioma}>
        <p className="text-sm text-muted-foreground">
          {translate("Plans, invoices, and billing.", idioma)}
        </p>
      </CabecalhoDaSubTela>
      {painel ? (
        <>
          <PainelDaAssinatura dados={painel} idioma={idioma} />
          {painel.assinatura && (
            <AcoesDaAssinatura
              estado={painel.assinatura.estado}
              temProvedor={painel.assinatura.provedor !== null}
              assinaturasVivas={painel.assinatura.assinaturas_vivas}
              linkDePagamento={painel.assinatura.link_de_pagamento}
              cancelaNoFim={painel.assinatura.cancela_no_fim}
              planosParaTroca={painel.planosParaTroca}
              planoAtual={painel.plano ? { id: painel.plano.id, nome: painel.plano.nome, preco_cents: painel.plano.preco_cents, moeda: painel.plano.moeda, intervalo: painel.plano.intervalo, max_assentos: painel.plano.max_assentos, max_canais: painel.plano.max_canais, teto_ia_usd_cents: painel.plano.teto_ia_usd_cents } : null}
              periodoPagoDesde={painel.assinatura.periodo_pago_desde}
              proximoVencimento={painel.assinatura.proximo_vencimento}
              trocaPagamentoUrl={painel.assinatura.troca_pagamento_url}
              trocaStatus={painel.assinatura.troca_status}
              instanteCalculo={new Date().toISOString()}
              provedor={painel.checkout.provedor}
              documentoDoCadastro={painel.checkout.documentoDoCadastro}
              voltouDoCheckout={(await searchParams).voltou === "1"}
              noHub={false}
              fuso={painel.fuso}
            />
          )}
        </>
      ) : (
        <Card className="max-w-xl p-6">
          <h2 className="text-sm font-semibold">{translate("Coming soon — Phase 2", idioma)}</h2>
          <p className="mt-2 text-sm text-muted-foreground">
            {translate("Billing comes in Phase 2 of the roadmap.", idioma)}{" "}
            {suporte ? (
              <>
                {translate("For payment questions, contact", idioma)}{" "}
                <a className="underline" href={`mailto:${suporte}`}>
                  {suporte}
                </a>
                .
              </>
            ) : (
              <>{translate("For payment questions, talk to whoever administers this system.", idioma)}</>
            )}
          </p>
        </Card>
      )}
    </div>
  );
}
