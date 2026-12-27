import { redirect } from "next/navigation";

import { SubpageHeader } from "@/components/settings/SubScreenHeader";
import { requireAuth, resolveActiveOrg } from "@/lib/auth/server";
import { ROLE_RANK } from "@/lib/auth/types";
import { isModuleEnabled } from "@/lib/installation/modules";
import { createAdminClient } from "@/lib/supabase/admin";
import { createClient } from "@/lib/supabase/server";
import { PipelinesClient, type PipelineStage, type PipelineRow } from "./_client";
import { PipelineBlueprint } from "./_pipelines-blueprint";
import { translate } from "@/lib/i18n/dicionario";

export const dynamic = "force-dynamic";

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

  const { data: etapas } = await supabase
    .from("crm_stages")
    .select("id, pipeline_id, name, is_archived, is_won, is_lost")
    .eq("organization_id", activeOrg.orgId)
    .order("position", { ascending: true });
  const etapasPorFunil: Record<string, PipelineStage[]> = {};
  for (const e of (etapas ?? []) as Array<PipelineStage & { pipeline_id: string }>) {
    (etapasPorFunil[e.pipeline_id] ??= []).push(e);
  }
  const idioma = user.idioma;
  const comandaDisponivel = podeEditarConfig && (await isModuleEnabled(createAdminClient(), "financeiro"));

  return (
    <div className="flex h-full flex-col gap-6 p-6">
      <SubpageHeader titulo={translate("Pipeline stages", idioma)} idioma={idioma}>
        <p className="text-sm text-muted-foreground">
          {translate("Where the agent takes the card at each step of the conversation", idioma)}
          {podeEditarConfig
            ? translate(", vocabulary, custom fields, and loss reasons", idioma)
            : ""}
          .
        </p>
      </SubpageHeader>
      {/* Exportar/importar (#1995): manager+, a mesma régua desta página. Fica
          fora de `PipelinesClient` porque a organização sem funil é justamente
          quem mais precisa de importar. */}
      <PipelineBlueprint />
      <PipelinesClient
        pipelines={pipelines}
        etapas={etapasPorFunil}
        podeEditarConfig={podeEditarConfig}
        comandaDisponivel={comandaDisponivel}
      />
    </div>
  );
}
