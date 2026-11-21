import { requireSupportWrite } from "@/lib/impersonate/support";
/** POST /api/v1/leads/[id]/clone — levar o negócio para OUTRO funil. */
import { randomUUID } from "node:crypto";
import { type NextRequest } from "next/server";

import { criarCloneNoFunil } from "@/lib/leads/clone-com-anexos";
import { ocultarProvaMetaNaResposta } from "@/lib/leads/prova-meta-lead-submitted";
import { modoDeReabertura } from "@/lib/leads/reabertura";
import {
  recusaDeCamposObrigatorios,
  settingsDoFunil,
  validaCamposExigidos,
} from "@/lib/leads/campos-exigidos";
import { listPipelinesHandler } from "@/app/api/v1/pipelines/_handler";
import type { HandlerCtx } from "@/lib/api/handlers/types";
import { ApiError } from "@/lib/api/types";
import { ok, fail } from "@/lib/api/wrappers";
import { audit } from "@/lib/audit";
import { requireRole } from "@/lib/auth/require-role";
import { traduzir } from "@/lib/i18n/dicionario";
import {
  FUNIL_DE_DESTINO_NAO_ENCONTRADO,
  ORIGEM_SEM_ETAPA_DE_PERDA,
  escolheEtapaDeDestino,
  montaPayloadDoClone,
  recusaTrocaDeFunil,
  registroDoDestino,
  type EtapaDoFunil,
  type OrigemParaClonar,
} from "@/lib/leads/clonar-para-funil";
import { emitLeadActivity } from "@/lib/leads/activity-emitter";
import { registraFalhaDeAtividade } from "@/lib/leads/activity-write-failure";
import { encerraDemanda } from "@/lib/leads/encerramento";
import {
  motivoDaPerdaDaOrigem,
  recusaDeMotivoForaDoVocabulario,
} from "@/lib/leads/motivo-da-perda";
import { cloneLeadSchema, validateRequest } from "@/lib/schemas";
import { createAdminClient } from "@/lib/supabase/admin";
import { logger } from "@/lib/logger";
import { createClient } from "@/lib/supabase/server";

export const dynamic = "force-dynamic";

/**
 * A etapa como a tela de destino precisa dela: `id`/`name` para o seletor e os
 * três campos que dizem se ela pode RECEBER o negócio.
 */
interface EtapaDeDestino {
  id: string;
  pipeline_id: string;
  name: string;
  /** `numeric` no Postgres chega como string pelo PostgREST. */
  position: number | string;
  is_won: boolean;
  is_lost: boolean;
}

/** O que a tela recebe: sem `pipeline_id`, que já é a chave do funil na resposta. */
type EtapaNaResposta = Omit<EtapaDeDestino, "pipeline_id">;

/** GET /api/v1/leads/[id]/clone — para ONDE este negócio pode ir. */
export async function GET(
  _req: NextRequest,
  ctx: { params: Promise<{ id: string }> },
): Promise<Response> {
  const requestId = randomUUID();
  const { id: leadId } = await ctx.params;

  const supabase = await createClient();
  const authz = await requireRole("agent", { requestId, resource: "crm_leads" });
  if (!authz.ok) return authz.response;
  const t = (texto: string) => traduzir(texto, authz.user.idioma);

  const { data: origem, error: selErr } = await supabase
    .from("crm_leads")
    .select("id, pipeline_id")
    .eq("id", leadId)
    .eq("organization_id", authz.org.orgId)
    .maybeSingle();
  if (selErr) return fail("internal_error", selErr.message, 500, { requestId });
  if (!origem) return fail("not_found", t("Lead not found."), 404, { requestId });

  const { pipelines } = await listPipelinesHandler(supabase, {
    organization_id: authz.org.orgId,
    actor: { type: "user", id: authz.user.id },
    requestId,
  });

  const idsDosDestinos = pipelines
    .filter((p) => p.id !== (origem as { pipeline_id: string }).pipeline_id)
    .map((p) => p.id);

  // Funil único (instalação nova) não é erro: a tela explica que não há destino.
  // Sem esta guarda o `.in("pipeline_id", [])` iria ao banco pedir nada.
  const { data: etapas, error: stagesErr } =
    idsDosDestinos.length === 0
      ? { data: [] as EtapaDeDestino[], error: null }
      : await supabase
          .from("crm_stages")
          .select("id, pipeline_id, name, position, is_won, is_lost")
          .eq("organization_id", authz.org.orgId)
          .in("pipeline_id", idsDosDestinos)
          .eq("is_archived", false)
          .order("position", { ascending: true });

  if (stagesErr) return fail("internal_error", stagesErr.message, 500, { requestId });

  const etapasPorFunil = new Map<string, EtapaNaResposta[]>();
  for (const etapa of (etapas ?? []) as EtapaDeDestino[]) {
    const lista = etapasPorFunil.get(etapa.pipeline_id) ?? [];
    lista.push({
      id: etapa.id,
      name: etapa.name,
      position: etapa.position,
      is_won: etapa.is_won,
      is_lost: etapa.is_lost,
    });
    etapasPorFunil.set(etapa.pipeline_id, lista);
  }

  const destinos = pipelines
    .filter((p) => p.id !== (origem as { pipeline_id: string }).pipeline_id)
    .map((p) => ({ id: p.id, name: p.name, stages: etapasPorFunil.get(p.id) ?? [] }));

  return ok({ pipelines: destinos }, { requestId });
}

export async function POST(
  req: NextRequest,
  ctx: { params: Promise<{ id: string }> },
): Promise<Response> {
  const supportDenied = await requireSupportWrite();
  if (supportDenied) return supportDenied;

  const requestId = randomUUID();
  const { id: leadId } = await ctx.params;

  const supabase = await createClient();
  // spec 13 §4: escrita é agent+ (viewer é read-only).
  const authz = await requireRole("agent", { requestId, resource: "crm_leads" });
  if (!authz.ok) return authz.response;
  const t = (texto: string) => traduzir(texto, authz.user.idioma);

  const handlerCtx: HandlerCtx = {
    organization_id: authz.org.orgId,
    actor: { type: "user", id: authz.user.id },
    requestId,
    idioma: authz.user.idioma,
  };

  try {
    const input = await validateRequest(cloneLeadSchema, req);

    // Filtro por organização explícito como defesa em profundidade:
    const { data: origem, error: selErr } = await supabase
      .from("crm_leads")
      .select("*")
      .eq("id", leadId)
      .eq("organization_id", handlerCtx.organization_id)
      .maybeSingle();

    if (selErr) {
      return fail("internal_error", selErr.message, 500, { requestId });
    }
    if (!origem) {
      return fail("not_found", t("Lead not found."), 404, { requestId });
    }

    const { data: pipelineDestino, error: pipeErr } = await supabase
      .from("crm_pipelines")
      .select("id, name")
      .eq("id", input.pipeline_id)
      .eq("organization_id", handlerCtx.organization_id)
      .maybeSingle();

    if (pipeErr) {
      return fail("internal_error", pipeErr.message, 500, { requestId });
    }
    if (!pipelineDestino) {
      return fail("pipeline_not_found", t(FUNIL_DE_DESTINO_NAO_ENCONTRADO), 404, { requestId });
    }

    // O funil de ORIGEM responde DUAS coisas antes da primeira escrita:
    const { data: pipelineOrigem, error: origemPipeErr } = await supabase
      .from("crm_pipelines")
      .select("settings, name")
      .eq("id", (origem as OrigemParaClonar).pipeline_id)
      .eq("organization_id", handlerCtx.organization_id)
      .maybeSingle();

    if (origemPipeErr) {
      return fail("internal_error", origemPipeErr.message, 500, { requestId });
    }
    const modoDaOrigem = modoDeReabertura(
      (pipelineOrigem as { settings?: unknown } | null)?.settings,
    );

    const recusa = recusaTrocaDeFunil(
      origem as OrigemParaClonar,
      input.pipeline_id,
      modoDaOrigem,
    );
    if (recusa) {
      return fail(recusa.code, t(recusa.texto), recusa.status, { requestId });
    }

    // `lost_reason` chega do chamador como string livre (cloneLeadSchema só exige
    // não-vazia), e quem o recusa é `fn_validate_lost_reason_required` — no …
    const motivoRecusado = recusaDeMotivoForaDoVocabulario({
      motivo: input.lost_reason,
      settingsDoFunil: (pipelineOrigem as { settings?: unknown } | null)?.settings ?? null,
      idioma: authz.user.idioma,
    });
    if (motivoRecusado) {
      return fail(motivoRecusado.codigo, motivoRecusado.mensagem, 422, { requestId });
    }

    const { data: etapas, error: stagesErr } = await supabase
      .from("crm_stages")
      .select("id, pipeline_id, position, is_won, is_lost, is_archived")
      .eq("organization_id", handlerCtx.organization_id)
      .eq("pipeline_id", input.pipeline_id)
      .eq("is_archived", false)
      .order("position", { ascending: true });

    if (stagesErr) {
      return fail("internal_error", stagesErr.message, 500, { requestId });
    }

    const destino = escolheEtapaDeDestino(
      (etapas ?? []) as EtapaDoFunil[],
      input.stage_id ?? null,
    );
    if (!destino.ok) {
      return fail(destino.code, t(destino.texto), destino.status, { requestId });
    }

    // O clone nasce numa etapa do funil de destino, e entrar nela é o mesmo
    // gatilho do arrasto e da retomada:
    const settingsDoDestino = await settingsDoFunil(supabase, destino.etapa.pipeline_id);
    const vereditoDeCampos = validaCamposExigidos({
      lead: { custom_fields: (origem as OrigemParaClonar).custom_fields ?? {} },
      settingsDoFunil: settingsDoDestino,
      destino: { stageId: destino.etapa.id, desfecho: null },
      motivoDeGanho: null,
      semAnexosAinda: true,
    });
    if (vereditoDeCampos.faltando.length > 0) {
      const recusaDeCampos = recusaDeCamposObrigatorios(
        vereditoDeCampos.faltando,
        authz.user.idioma,
      );
      return fail(recusaDeCampos.codigo, recusaDeCampos.mensagem, 422, {
        details: { faltando: vereditoDeCampos.faltando },
        requestId,
      });
    }

    // `encerraDemanda` recusa com 422 `pipeline_no_lost_stage` quando o funil de
    // ORIGEM não tem etapa de perda não arquivada — e ele roda DEPOIS da criação …
    const origemJaEncerrada = (origem as OrigemParaClonar).status !== "open";
    if (!origemJaEncerrada) {
      const { data: etapaDePerdaDaOrigem, error: perdaErr } = await supabase
        .from("crm_stages")
        .select("id")
        .eq("organization_id", handlerCtx.organization_id)
        .eq("pipeline_id", (origem as OrigemParaClonar).pipeline_id)
        .eq("is_lost", true)
        .eq("is_archived", false)
        .limit(1)
        .maybeSingle();

      if (perdaErr) {
        return fail("internal_error", perdaErr.message, 500, { requestId });
      }
      if (!etapaDePerdaDaOrigem) {
        return fail(
          "pipeline_no_lost_stage",
          t(ORIGEM_SEM_ETAPA_DE_PERDA),
          422,
          { requestId },
        );
      }
    }

    // O card do destino nasce COM os anexos do card de origem (#4544):
    const servidor = createAdminClient();
    const sourceMetadataDoClone = montaPayloadDoClone(origem as OrigemParaClonar, destino.etapa).source_metadata;
    const semVinculo = { ...sourceMetadataDoClone };
    delete semVinculo.clonado_de;
    // A origem que já foi levada antes (nova tentativa do `novo_negocio`) traz
    // o `movido_para` dela, e o clone o herda como sempre herdou — pelo UPDATE.
    delete semVinculo.movido_para;
    const { clone, anexos } = await criarCloneNoFunil(
      supabase,
      handlerCtx,
      origem as OrigemParaClonar,
      destino.etapa,
      { ajustes: { source_metadata: semVinculo } },
    );

    // Falha parcial segue a regra do cabeçalho: o clone já existe (visível e
    // corrigível), a origem fica ABERTA — o encerramento vem depois daqui — e a …
    const { data: vinculado, error: vinculoErr } = await servidor
      .from("crm_leads")
      .update({ source_metadata: sourceMetadataDoClone })
      .eq("id", String(clone.id))
      .eq("organization_id", handlerCtx.organization_id)
      .select("source_metadata")
      .maybeSingle();
    if (vinculoErr || !vinculado) {
      logger.error("[leads/clone] o clone nasceu, mas o vínculo com a origem não foi gravado", {
        lead_id: leadId,
        cloned_lead_id: clone.id,
        organization_id: handlerCtx.organization_id,
        error: vinculoErr?.message ?? "nenhuma linha atualizada",
        requestId,
      });
      return fail("internal_error", vinculoErr?.message ?? "clone_link_not_written", 500, {
        details: { cloned_lead_id: clone.id },
        requestId,
      });
    }
    clone.source_metadata = (vinculado as { source_metadata: unknown }).source_metadata;

    const destination = registroDoDestino(clone);
    const nomeDoFunilDeOrigem = (pipelineOrigem as { name?: string | null } | null)?.name ?? null;
    const nomeDoFunilDeDestino = (pipelineDestino as { name?: string | null }).name ?? null;

    // `source_metadata` guarda os ponteiros, mas nenhuma tela o lê — a linha do
    // tempo do dossiê vem de `crm_lead_activities` (hooks/leads/useLeadTimeline.ts). …
    const atividadeDoClone = await emitLeadActivity(supabase, {
      organizationId: handlerCtx.organization_id,
      leadId: String(destination.lead_id),
      contactId: (origem as OrigemParaClonar).contact_id ?? null,
      type: "moved_from_pipeline",
      sourceModule: "crm",
      sourceId: leadId,
      actor: handlerCtx.actor,
      reason: nomeDoFunilDeOrigem ? `Came from the ${nomeDoFunilDeOrigem} pipeline` : "Came from another pipeline",
      payload: {
        from_pipeline_id: (origem as OrigemParaClonar).pipeline_id,
        from_lead_id: leadId,
      },
    });
    if (!atividadeDoClone.ok) {
      // Falha BAIXO, como em `encerraDemanda`: o clone já existe, e prender a
      // troca à timeline deixaria a operação refém do registro.
      await registraFalhaDeAtividade(supabase, {
        organizationId: handlerCtx.organization_id,
        leadId: String(destination.lead_id),
        tipo: "moved_from_pipeline",
        origem: "app/api/v1/leads/[id]/clone",
        erro: atividadeDoClone.error,
        requestId,
      });
    }

    // Escrever `lost` por cima de `won` — ou por cima de `lost` com OUTRO motivo
    // — apagaria o desfecho anterior, que é justamente metade do valor desta …
    const motivo = origemJaEncerrada
      ? ((origem as { lost_reason?: string | null }).lost_reason ?? null)
      : motivoDaPerdaDaOrigem(input.lost_reason);
    let origemEncerrada: Record<string, unknown> | null = null;
    if (!origemJaEncerrada) {
      const encerrada = await encerraDemanda(supabase, handlerCtx, {
        leadId,
        desfecho: "lost",
        motivo,
        razaoNaTimeline: nomeDoFunilDeDestino
          ? `Moved to the ${nomeDoFunilDeDestino} pipeline`
          : "Moved to another pipeline",
        payloadNaTimeline: {
          to_pipeline_id: input.pipeline_id,
          to_lead_id: destination.lead_id,
        },
      });
      origemEncerrada = encerrada.lead as Record<string, unknown>;
    }

    // Onde a origem foi parar. Fica na ORIGEM porque o clone já carrega
    // `clonado_de`: cada lado guarda o ponteiro para o outro.
    const sourceMetadata = {
      ...(((origem as OrigemParaClonar).source_metadata ?? {}) as Record<string, unknown>),
      movido_para: destination,
    };

    const { data: origemFinal, error: updErr } = await servidor
      .from("crm_leads")
      .update({ source_metadata: sourceMetadata, updated_at: new Date().toISOString() })
      .eq("id", leadId)
      .eq("organization_id", handlerCtx.organization_id)
      .select("*")
      .maybeSingle();

    if (updErr) {
      return fail("internal_error", updErr.message, 500, { requestId });
    }

    await audit({
      action: "lead.moved_to_pipeline",
      actorUserId: authz.user.id,
      organizationId: handlerCtx.organization_id,
      resourceType: "crm_lead",
      resourceId: leadId,
      requestId,
      metadata: {
        actor_type: "user",
        from_pipeline_id: (origem as OrigemParaClonar).pipeline_id,
        to_pipeline_id: input.pipeline_id,
        to_stage_id: destino.etapa.id,
        cloned_lead_id: destination.lead_id,
        lost_reason: motivo,
      },
    });

    // 201 e não 200: a rota CRIA um recurso, como `POST /api/v1/leads`
    // (app/api/v1/leads/route.ts).
    return ok(
      {
        lead: clone,
        origem: ocultarProvaMetaNaResposta((origemFinal ?? origemEncerrada ?? origem) as Record<string, unknown>),
        // Quantos anexos o card novo herdou da origem (#4544). Aditivo no
        // contrato: quem já lia `lead`/`origem` não muda.
        anexos: anexos.copiados,
      },
      { requestId, status: 201 },
    );
  } catch (err) {
    if (err instanceof ApiError) {
      return fail(err.code, err.message, err.status, {
        details: err.details as Record<string, unknown> | undefined,
        requestId,
      });
    }
    throw err;
  }
}
