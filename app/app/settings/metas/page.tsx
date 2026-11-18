/**
 * Configurações → Meta de vendas (issue #3025, fatia 1).
 *
 * ─── Por que a porta fica em Configurações, e não no Desempenho ─────────────
 * O Desempenho é onde se LÊ o progresso — a tela de uso diário, aberta por
 * ATTENDANT e manager. Definir o alvo é decisão de quem administra a empresa, e
 * ela se toma uma vez por mês. Mesma separação das vizinhas: o número se lê em
 * Análise, e se ajusta em Configurações.
 *
 * ─── `manager+`, e a tela diz por quê ───────────────────────────────────────
 * `definirMetaMensal` é quem autoriza na action; aqui o gate é a MESMA
 * régua (o dono da instalação entra), e quem estiver abaixo vai para /403 em vez
 * de ver um formulário que não salva. O ponto de leitura é o client de SESSÃO:
 * a RLS de `crm_metas` deixa qualquer membro LER a meta da empresa, então o
 * valor atual aparece sem client privilegiado nenhum.
 */
import { redirect } from "next/navigation";

import { CabecalhoDaSubTela } from "@/components/settings/CabecalhoDaSubTela";
import { requireAuth, resolveActiveOrg } from "@/lib/auth/server";
import { ROLE_RANK, escreveComoPlatformAdmin } from "@/lib/auth/types";
import { traduzir } from "@/lib/i18n/dicionario";
import { mesLocal } from "@/lib/metas/periodo";
import { createClient } from "@/lib/supabase/server";

import { FormularioDaMeta } from "./_form";

export const metadata = { title: "Sales goal" };
export const dynamic = "force-dynamic";

export default async function MetaDeVendasPage() {
  const user = await requireAuth();
  const activeOrg = await resolveActiveOrg(user);
  if (!activeOrg) redirect("/app");
  // O dono da instalação (sem modo suporte) passa; o resto precisa de manager.
  if (!(escreveComoPlatformAdmin(user) && !user.support) && ROLE_RANK[activeOrg.role] < ROLE_RANK.manager) {
    redirect("/403");
  }

  const mes = mesLocal();
  const supabase = await createClient();
  const { data } = await supabase
    .from("crm_metas")
    .select("alvo")
    .eq("organization_id", activeOrg.orgId)
    .eq("indicador", "vendas_ganhas")
    .is("pipeline_id", null)
    .eq("periodo", `${mes}-01`)
    .maybeSingle();
  const alvoAtual = ((data as { alvo?: number } | null)?.alvo ?? null) as number | null;

  const idioma = user.idioma;
  const t = (texto: string) => traduzir(texto, idioma);

  return (
    <div className="flex h-full flex-col gap-6 overflow-y-auto p-6">
      <CabecalhoDaSubTela className="flex flex-col gap-2" titulo={t("Sales goal")} idioma={idioma}>
        <p className="max-w-2xl text-sm text-muted-foreground">
          {t(
            "How much the company wants to sell this month. Performance then shows how much has been done against that number — the actual, the percentage and how much is left.",
          )}
        </p>
      </CabecalhoDaSubTela>

      <FormularioDaMeta mes={mes} alvoAtual={alvoAtual} />

      <p className="max-w-2xl text-xs text-muted-foreground">
        {t(
          "In this first version the goal is for the WHOLE company, for the number of won sales: what counts is a deal closed as won within the month. Goals per salesperson, for longer periods and per pipeline come in the next slices.",
        )}
      </p>
    </div>
  );
}
