/**
 * GET /api/v1/message-templates/exportar — as respostas rápidas COMPARTILHADAS
 * da organização ativa, como arquivo (issue #1995).
 */
import { randomUUID } from "node:crypto";
import { type NextRequest } from "next/server";

import { audit } from "@/lib/audit";
import { fail } from "@/lib/api/wrappers";
import { requireRole } from "@/lib/auth/require-role";
import { traduzir } from "@/lib/i18n/dicionario";
import { createClient } from "@/lib/supabase/server";
import {
  TETO_DE_ITENS_DO_BLUEPRINT,
  blueprintDasRespostasRapidas,
  nomeDoArquivo,
  type LinhaExportavel,
} from "@/lib/templates/blueprint";

export const dynamic = "force-dynamic";

/** `midias` não vai para o arquivo — entra para CONTAR o que ficou de fora. */
const COLUNAS = "title, body, shortcut, mostrar_na_barra, midias";

export async function GET(_req: NextRequest): Promise<Response> {
  const requestId = randomUUID();

  const authz = await requireRole("manager", {
    requestId,
    resource: "message_templates",
  });
  if (!authz.ok) return authz.response;
  const t = (texto: string) => traduzir(texto, authz.user.idioma);

  const supabase = await createClient();
  const { data, error } = await supabase
    .from("message_templates")
    .select(COLUNAS)
    .eq("organization_id", authz.org.orgId)
    // Só as compartilhadas — ver o cabeçalho.
    .is("owner_user_id", null)
    .order("ordem", { ascending: true })
    .order("updated_at", { ascending: false })
    .order("id", { ascending: true })
    // Um a mais que o teto: basta para saber que passou, sem ler a tabela toda.
    .limit(TETO_DE_ITENS_DO_BLUEPRINT + 1);

  if (error) {
    return fail("internal_error", t("Error exporting quick replies."), 500, { requestId });
  }

  const linhas = (data ?? []) as unknown as LinhaExportavel[];
  // Arquivo vazio não é blueprint: quem importa não teria o que aplicar, e a
  // tela mostraria "importei zero" como se tivesse dado certo.
  if (linhas.length === 0) {
    return fail(
      "state_conflict",
      t("There are no shared quick replies to export."),
      409,
      { requestId },
    );
  }

  // Acima do teto o import recusaria o próprio arquivo. Exportar assim seria
  // entregar um arquivo que nenhuma instalação aceita — então a recusa é aqui …
  if (linhas.length > TETO_DE_ITENS_DO_BLUEPRINT) {
    return fail(
      "state_conflict",
      t(
        "The blueprint carries up to 200 shared quick replies, and this organization has more than that. Nothing was exported.",
      ),
      409,
      { requestId, details: { teto: TETO_DE_ITENS_DO_BLUEPRINT } },
    );
  }

  const { blueprint, midiasNaoExportadas } = blueprintDasRespostasRapidas(linhas);

  await audit({
    action: "template.exported",
    actorUserId: authz.user.id,
    organizationId: authz.org.orgId,
    resourceType: "message_template",
    resourceId: null,
    requestId,
    metadata: {
      // QUANTAS e QUANTAS COM MÍDIA — nunca título nem corpo: o audit de export
      // existe para provar o que saiu, não para guardar o script de venda.
      total: blueprint.itens.length,
      midias_nao_exportadas: midiasNaoExportadas,
      versao: blueprint.versao,
      tipo: blueprint.tipo,
    },
  });

  return new Response(JSON.stringify(blueprint, null, 2), {
    status: 200,
    headers: {
      "Content-Type": "application/json; charset=utf-8",
      "Content-Disposition": `attachment; filename="${nomeDoArquivo()}"`,
      "Cache-Control": "no-store",
      "X-Request-Id": requestId,
      // O que o arquivo deixou para trás, legível por quem integra sem abrir o
      // corpo: mídia não viaja (o caminho é da organização de origem).
      ...(midiasNaoExportadas > 0
        ? { "X-Blueprint-Midias-Nao-Exportadas": String(midiasNaoExportadas) }
        : {}),
    },
  });
}
