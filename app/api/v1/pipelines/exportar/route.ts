/**
 * GET /api/v1/pipelines/exportar — os FUNIS da organização ativa, com as
 * etapas, como arquivo (issue #1995, fatia 2).
 */
import { randomUUID } from "node:crypto";
import { type NextRequest } from "next/server";

import { fail } from "@/lib/api/wrappers";
import { audit } from "@/lib/audit";
import { requireRole } from "@/lib/auth/require-role";
import { traduzir } from "@/lib/i18n/dicionario";
import { createClient } from "@/lib/supabase/server";
import { TETO_DE_ITENS_DO_BLUEPRINT } from "@/lib/templates/blueprint";
import {
  blueprintDeFunis,
  nomeDoArquivoDeFunis,
  type EtapaExportavel,
  type FunilExportavel,
} from "@/lib/templates/blueprint-de-funis";

export const dynamic = "force-dynamic";

export async function GET(_req: NextRequest): Promise<Response> {
  const requestId = randomUUID();

  const authz = await requireRole("manager", {
    requestId,
    resource: "crm_pipelines",
  });
  if (!authz.ok) return authz.response;
  const t = (texto: string) => traduzir(texto, authz.user.idioma);

  const supabase = await createClient();
  const { data: funis, error } = await supabase
    .from("crm_pipelines")
    .select("id, name, description, position")
    .eq("organization_id", authz.org.orgId)
    // Arquivado é histórico do destino, não configuração.
    .eq("is_archived", false)
    .order("position", { ascending: true })
    .order("id", { ascending: true })
    // Um a mais que o teto: basta para saber que passou, sem ler a tabela toda.
    .limit(TETO_DE_ITENS_DO_BLUEPRINT + 1);

  if (error) {
    return fail("internal_error", t("Error exporting pipelines."), 500, { requestId });
  }

  const linhas = (funis ?? []) as unknown as FunilExportavel[];

  // Arquivo vazio não é blueprint: quem importa não teria o que aplicar, e a
  // tela mostraria "importei zero" como se tivesse dado certo.
  if (linhas.length === 0) {
    return fail("state_conflict", t("There are no pipelines to export."), 409, { requestId });
  }

  // Acima do teto o import recusaria o próprio arquivo — a recusa é aqui.
  if (linhas.length > TETO_DE_ITENS_DO_BLUEPRINT) {
    return fail(
      "state_conflict",
      t(
        "The blueprint carries up to 200 pipelines, and this organization has more than that. Nothing was exported.",
      ),
      409,
      { requestId, details: { teto: TETO_DE_ITENS_DO_BLUEPRINT } },
    );
  }

  const { data: etapas, error: erroDasEtapas } = await supabase
    .from("crm_stages")
    .select("pipeline_id, name, color, is_won, is_lost, position")
    .eq("organization_id", authz.org.orgId)
    .eq("is_archived", false)
    .in(
      "pipeline_id",
      linhas.map((funil) => funil.id),
    )
    // A ordem do quadro é a informação que mais se perde numa migração.
    .order("position", { ascending: true })
    .order("id", { ascending: true });

  if (erroDasEtapas) {
    return fail("internal_error", t("Error exporting pipelines."), 500, { requestId });
  }

  const linhasDeEtapa = (etapas ?? []) as unknown as EtapaExportavel[];
  const totalPorFunil = new Map<string, number>();
  for (const etapa of linhasDeEtapa) {
    totalPorFunil.set(etapa.pipeline_id, (totalPorFunil.get(etapa.pipeline_id) ?? 0) + 1);
  }

  // Funil sem etapa ATIVA é quadro morto no destino, e o import recusa um
  // funil sem etapa pelo motivo `itens` — exportar assim seria entregar um …
  if (linhas.some((funil) => (totalPorFunil.get(funil.id) ?? 0) === 0)) {
    return fail(
      "state_conflict",
      t(
        "There's a pipeline without active stages in this organization, and the pipelines blueprint doesn't create a board without columns. Nothing was exported.",
      ),
      409,
      { requestId },
    );
  }

  if ([...totalPorFunil.values()].some((total) => total > TETO_DE_ITENS_DO_BLUEPRINT)) {
    return fail(
      "state_conflict",
      t(
        "The blueprint carries up to 200 stages per pipeline, and this organization has a pipeline with more than that. Nothing was exported.",
      ),
      409,
      { requestId, details: { teto: TETO_DE_ITENS_DO_BLUEPRINT } },
    );
  }

  const blueprint = blueprintDeFunis(linhas, linhasDeEtapa);

  await audit({
    action: "pipeline.exported",
    actorUserId: authz.user.id,
    organizationId: authz.org.orgId,
    resourceType: "crm_pipeline",
    resourceId: null,
    requestId,
    metadata: {
      // QUANTOS funis e etapas — nunca nome de funil nem de etapa.
      total: blueprint.itens.length,
      etapas: linhasDeEtapa.length,
      versao: blueprint.versao,
      tipo: blueprint.tipo,
    },
  });

  return new Response(JSON.stringify(blueprint, null, 2), {
    status: 200,
    headers: {
      "Content-Type": "application/json; charset=utf-8",
      "Content-Disposition": `attachment; filename="${nomeDoArquivoDeFunis()}"`,
      "Cache-Control": "no-store",
      "X-Request-Id": requestId,
    },
  });
}
