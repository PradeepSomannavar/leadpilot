import { redirect } from "next/navigation";

import { CabecalhoDaSubTela } from "@/components/settings/CabecalhoDaSubTela";
import { requireAuth, resolveActiveOrg } from "@/lib/auth/server";
import { ROLE_RANK } from "@/lib/auth/types";
import { isModuleEnabled } from "@/lib/instalacao/modulos";
import { createAdminClient } from "@/lib/supabase/admin";
import { createClient } from "@/lib/supabase/server";
import { PipelinesClient, type EtapaDoFunil, type PipelineRow } from "./_client";
import { BlueprintDeFunis } from "./_blueprint-de-funis";
import { translate } from "@/lib/i18n/dicionario";

export const dynamic = "force-dynamic";

/** ⚠️ A PÁGINA É manager+, O EDITOR DE VOCABULÁRIO CONTINUA admin. */
export default async function PipelinesSettingsPage() {
  const user = await requireAuth();
  const activeOrg = await resolveActiveOrg(user);
  if (!activeOrg) redirect("/app");
  if (!(user.is_platform_admin && !user.support) && ROLE_RANK[activeOrg.role] < ROLE_RANK.manager) {
    redirect("/403");
  }
  const podeEditarConfig =
    (user.is_platform_admin && !user.support) || ROLE_RANK[activeOrg.role] >= ROLE_RANK.admin;

  const supabase = await createClient();
  const { data } = await supabase
    .from("crm_pipelines")
    .select("id, name, slug, vocabulary, settings, is_default, is_client_pipeline")
    .eq("organization_id", activeOrg.orgId)
    .eq("is_archived", false)
    .order("position");

  const pipelines = (data ?? []) as PipelineRow[];

  // AS ETAPAS DE CADA FUNIL entram para o editor de `obrigatorio_em` (#1536):
  // sem elas a tela não tem o que oferecer como "exigir ao entrar aqui".
  const { data: etapas } = await supabase
    .from("crm_stages")
    .select("id, pipeline_id, name, is_archived, is_won, is_lost")
    .eq("organization_id", activeOrg.orgId)
    .order("position", { ascending: true });
  const etapasPorFunil: Record<string, EtapaDoFunil[]> = {};
  for (const e of (etapas ?? []) as Array<EtapaDoFunil & { pipeline_id: string }>) {
    (etapasPorFunil[e.pipeline_id] ??= []).push(e);
  }
  const idioma = user.idioma;
  // #1907: sem o módulo `financeiro` não há comanda, e o interruptor do ganho some.
  const comandaDisponivel = podeEditarConfig && (await isModuleEnabled(createAdminClient(), "financeiro"));

  return (
    <div className="flex h-full flex-col gap-6 p-6">
      <CabecalhoDaSubTela titulo={translate("Pipeline stages", idioma)} idioma={idioma}>
        <p className="text-sm text-muted-foreground">
          {translate("Where the agent takes the card at each step of the conversation", idioma)}
          {podeEditarConfig
            ? translate(", vocabulary, custom fields, and loss reasons", idioma)
            : ""}
          .
        </p>
      </CabecalhoDaSubTela>
      {/* Exportar/importar (#1995): manager+, a mesma régua desta página. Fica
          fora de `PipelinesClient` porque a organização sem funil é justamente
          quem mais precisa de importar. */}
      <BlueprintDeFunis />
      <PipelinesClient
        pipelines={pipelines}
        etapas={etapasPorFunil}
        podeEditarConfig={podeEditarConfig}
        comandaDisponivel={comandaDisponivel}
      />
    </div>
  );
}
