/**
 * POST /api/v1/pipelines/importar — aplica um blueprint de FUNIS na
 * organização ativa (issue #1995, fatia 2).
 */
import { randomUUID } from "node:crypto";
import { type NextRequest } from "next/server";

import { lerCorpoComTeto } from "@/lib/api/corpo-com-teto";
import { fail, ok } from "@/lib/api/wrappers";
import { audit } from "@/lib/audit";
import { requireRole } from "@/lib/auth/require-role";
import { marcaDaSaida } from "@/lib/branding/saida";
import { traduzir } from "@/lib/i18n/dicionario";
import { requireSupportWrite } from "@/lib/impersonate/support";
import { logger } from "@/lib/logger";
import { slugDeNome } from "@/lib/leads/stage-editing";
import { posicaoEntre, slugDeFunil, type FunilEditavel } from "@/lib/pipelines/pipeline-editing";
import { createClient } from "@/lib/supabase/server";
import { TETO_DE_ITENS_DO_BLUEPRINT, type MotivoDeRecusa } from "@/lib/templates/blueprint";
import {
  PASSO_DA_POSICAO_DA_ETAPA,
  funilJaAplicado,
  lerBlueprintDeFunis,
  nomeDeCopia,
  type EtapaDoBlueprintDeFunil,
  type FunilDoDestino,
} from "@/lib/templates/blueprint-de-funis";
import { lerFunis } from "../_funis";

export const dynamic = "force-dynamic";

/**
 * 2 MB, o mesmo teto do import de respostas rápidas. Um arquivo de 200 funis ×
 * 200 etapas cabe com folga;
 */
const TAMANHO_MAXIMO = 2 * 1024 * 1024;

/**
 * Cada motivo de recusa tem a sua mensagem — as três primeiras são as MESMAS do
 * import de respostas rápidas (o motivo é do envelope, não do tipo);
 */
function mensagemDoMotivo(motivo: MotivoDeRecusa): string {
  switch (motivo) {
    case "formato":
      return "This file isn't a {marca} blueprint.";
    case "versao":
      return "This blueprint is from another version of the format — this installation reads version 1.";
    case "tipo":
      return "This blueprint isn't for pipelines.";
    case "itens":
      return "The file has invalid pipelines: check the quantity (from 1 to 200), the pipeline name (up to 80), the description (up to 280) and the stages (from 1 to 200 per pipeline, with names up to 80).";
  }
}

export async function POST(req: NextRequest): Promise<Response> {
  const supportDenied = await requireSupportWrite();
  if (supportDenied) return supportDenied;

  const requestId = randomUUID();
  const authz = await requireRole("manager", {
    requestId,
    resource: "crm_pipelines",
  });
  if (!authz.ok) return authz.response;
  const t = (texto: string) => traduzir(texto, authz.user.idioma);
  const orgId = authz.org.orgId;

  // O teto vale sobre os BYTES lidos, com ou sem `content-length`.
  const corpo = await lerCorpoComTeto(req, TAMANHO_MAXIMO, {
    requestId,
    idioma: authz.user.idioma,
    acimaDoTeto: t("The file is over 2 MB."),
  });
  if (!corpo.ok) return corpo.response;
  const texto = await corpo.corpo.text();

  let bruto: unknown;
  try {
    bruto = JSON.parse(texto);
  } catch {
    return fail("invalid_request", t("The file isn't valid JSON."), 400, { requestId });
  }

  const lido = lerBlueprintDeFunis(bruto);
  if (!lido.ok) {
    // A marca é resolvida só quando a recusa a cita (formato) — a mesma ordem do
    // import de respostas rápidas:
    const marca = lido.motivo === "formato" ? (await marcaDaSaida(orgId)).nome : "";
    const recusa = t(mensagemDoMotivo(lido.motivo)).replace("{marca}", marca);
    return fail("validation_failed", recusa, 422, {
      requestId,
      details: lido.detalhes,
    });
  }

  const supabase = await createClient();
  // A frase de quem usa é esta; o motivo do banco vai para o log, nunca para a resposta.
  const falhou = (contexto: string, detalhe: string | undefined) => {
    logger.error(`pipelines.importar.${contexto}`, { requestId, orgId, detail: detalhe });
    return fail("internal_error", t("I couldn't import the pipelines blueprint. Nothing was applied."), 500, {
      requestId,
    });
  };

  let funis: FunilEditavel[];
  try {
    funis = await lerFunis(supabase, orgId);
  } catch (err) {
    return falhou("ler_funis", (err as Error).message);
  }

  // As etapas VIVAS do destino, para reconhecer o funil que já foi aplicado.
  const { data: etapasDoDestino, error: erroDaLeitura } = await supabase
    .from("crm_stages")
    .select("pipeline_id, name, color, is_won, is_lost")
    .eq("organization_id", orgId)
    .eq("is_archived", false)
    .order("position", { ascending: true });
  if (erroDaLeitura) return falhou("ler_etapas", erroDaLeitura.message);

  const etapasPorFunil = new Map<string, EtapaDoBlueprintDeFunil[]>();
  for (const etapa of (etapasDoDestino ?? []) as Array<{
    pipeline_id: string;
    name: string;
    color: string | null;
    is_won: boolean;
    is_lost: boolean;
  }>) {
    const lista = etapasPorFunil.get(etapa.pipeline_id) ?? [];
    lista.push({ nome: etapa.name, cor: etapa.color, is_won: etapa.is_won, is_lost: etapa.is_lost });
    etapasPorFunil.set(etapa.pipeline_id, lista);
  }
  const destino: FunilDoDestino[] = funis.map((funil) => ({
    name: funil.name,
    is_archived: funil.is_archived,
    etapas: etapasPorFunil.get(funil.id) ?? [],
  }));

  const criados: string[] = [];
  let etapasCriadas = 0;
  let renomeados = 0;
  let jaExistiam = 0;

  // Em série de propósito: o nome do próximo depende dos anteriores (sufixo de
  // cópia e ordem da lista), e o volume é de até 200 funis.
  for (const item of lido.itens) {
    // Reaplicar o mesmo arquivo não duplica (ver `funilJaAplicado`).
    if (funilJaAplicado(item, destino)) {
      jaExistiam += 1;
      continue;
    }

    const nome = nomeDeCopia(
      item.nome,
      funis.map((funil) => funil.name),
    );
    if (nome !== item.nome.trim()) renomeados += 1;

    const linha = {
      organization_id: orgId,
      name: nome,
      description: item.descricao,
      // Arquivados entram na conta do slug: o índice não é parcial.
      slug: slugDeFunil(
        nome,
        funis.map((funil) => funil.slug),
      ),
      // No fim da lista: o arquivo não decide o meio do quadro.
      position: posicaoEntre(funis[funis.length - 1]?.position ?? null, null),
      // Organização sem funil vivo ganha o primeiro importado como padrão — a
      // mesma regra do POST /pipelines (ver o cabeçalho).
      is_default: funis.filter((funil) => !funil.is_archived).length === 0,
      is_archived: false,
    };

    const { data: criado, error: erroDoFunil } = await supabase
      .from("crm_pipelines")
      .insert(linha)
      .select("id")
      .single();

    if (erroDoFunil || !criado) {
      await desfazerCriados(supabase, orgId, criados);
      return falhou("criar_funil", erroDoFunil?.message);
    }

    const pipelineId = (criado as { id: string }).id;
    criados.push(pipelineId);

    // A ordem é a do array: posição 1000, 2000, … — a mesma régua do POST.
    const slugsDaEtapa: string[] = [];
    const etapas = item.etapas.map((etapa, indice) => {
      const slug = slugDeNome(etapa.nome, slugsDaEtapa);
      slugsDaEtapa.push(slug);
      return {
        organization_id: orgId,
        pipeline_id: pipelineId,
        name: etapa.nome,
        slug,
        position: (indice + 1) * PASSO_DA_POSICAO_DA_ETAPA,
        color: etapa.cor,
        is_won: etapa.is_won,
        is_lost: etapa.is_lost,
        is_archived: false,
      };
    });

    const { error: erroDasEtapas } = await supabase.from("crm_stages").insert(etapas);

    if (erroDasEtapas) {
      await desfazerCriados(supabase, orgId, criados);
      return falhou("criar_etapas", erroDasEtapas.message);
    }

    etapasCriadas += etapas.length;
    // O próximo funil já enxerga este: nome e posição entram na conta.
    funis = funis.concat({
      id: pipelineId,
      name: linha.name,
      slug: linha.slug,
      description: linha.description,
      position: linha.position,
      is_default: linha.is_default,
      is_client_pipeline: false,
      is_archived: false,
    });
    destino.push({ name: linha.name, is_archived: false, etapas: item.etapas });
  }

  // Reaplicar sem criar nada não é mutação, e não audita.
  if (criados.length === 0) {
    return ok({ importados: 0, etapas: 0, renomeados: 0, ja_existiam: jaExistiam }, { requestId });
  }

  await audit({
    action: "pipeline.imported",
    actorUserId: authz.user.id,
    organizationId: orgId,
    resourceType: "crm_pipeline",
    resourceId: null,
    requestId,
    metadata: {
      // Contagem, nunca nomes: o audit diz o que a organização recebeu.
      total: criados.length,
      etapas: etapasCriadas,
      renomeados,
      ja_existiam: jaExistiam,
      teto: TETO_DE_ITENS_DO_BLUEPRINT,
    },
  });

  return ok(
    { importados: criados.length, etapas: etapasCriadas, renomeados, ja_existiam: jaExistiam },
    { status: 201, requestId },
  );
}

/** Desfaz TUDO o que esta requisição criou, na ordem inversa. */
async function desfazerCriados(
  supabase: Awaited<ReturnType<typeof createClient>>,
  orgId: string,
  criados: readonly string[],
): Promise<void> {
  for (const id of [...criados].reverse()) {
    await supabase.from("crm_pipelines").delete().eq("id", id).eq("organization_id", orgId);
  }
}
