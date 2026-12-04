import { observeServiceOrigin } from "@/lib/atendimento/origem";
import type { RiskBucket } from "@/lib/leads/risk-radar";
import {
  camposComAnexo,
  recusaDeCamposObrigatorios,
  settingsDoFunil,
  validaCamposExigidos,
} from "@/lib/leads/campos-exigidos";
import { decideMotivoDaPerda, recusaDeMotivoDaPerdaPeloBanco } from "@/lib/leads/motivo-da-perda";




export interface EstagioCandidato {
  id: string;
  name: string;
  agent_stage_hint: string | null;
  is_archived: boolean;

  is_lost?: boolean | null;
}

export type DestinoDoAgente =
  | { move: true; stageId: string; stageName: string }

  | { move: false; motivo: "sem_mapeamento"; passo: string }

  | { move: false; motivo: "ja_esta_la"; passo: string }
  /**
   * A etapa de destino FECHA O NEGÓCIO COMO PERDA (issue #917) — e perder exige
   * um motivo.
   *
   * ⚠️ A IA NÃO ESCREVE O MOTIVO, e não é timidez: `lost_reason` NÃO é texto
   * livre — o trigger `fn_validate_lost_reason_required` recusa (22023) um motivo
   * fora do vocabulário do funil (canônicos + `crm_pipelines.settings.lost_reasons`
   * do tenant). Um motivo inventado aqui seria recusado pelo banco OU, pior,
   * passaria colado num dos canônicos e gravaria no funil do cliente uma causa
   * que ninguém afirmou. O motivo é uma DECISÃO de quem está no negócio: o
   * agente sinaliza, o humano decide.
   *
   * Por isso o card NÃO se move, e este rótulo NÃO é incidente nem warn-only:
   * falta uma AÇÃO HUMANA. O espelho o traduz em item de inbox acionável
   * (`perda_sem_motivo` em MIRROR_WARN_ONLY? não — ver lib/agent-engine/edge/crm).
   *
   * ⚠️ O MOTIVO QUE JÁ ESTÁ NA LINHA NÃO AUTORIZA O AGENTE — e aqui o agente
   * responde diferente do arrasto e do lote, de propósito. Os dois humanos
   * passam `motivoAtual` a `decideMotivoDaPerda`; o agente não passa. Medido no
   * schema, e não suposto: o agente só trabalha negócio ABERTO
   * (`resolveActiveLeadForContact`) e só existe UMA etapa de perda por funil
   * (`uniq_crm_stages_pipeline_lost`). Então o único negócio com motivo gravado
   * que ele pode levar à etapa de perda é o REABERTO — `fn_crm_lead_close_on_stage`
   * devolve `status = 'open'` e não limpa `lost_reason`. Mover esse card fecharia
   * a perda NOVA com a causa da perda ANTERIOR: "preço", gravado meses atrás, sem
   * ninguém ter afirmado nada sobre esta. É a causa inventada do parágrafo de
   * cima, entrando pela porta do dado velho. Quem arrasta vê o card e decide; o
   * agente não vê o que mudou desde a primeira perda.
   *
   * ⚠️ `stageName` entra AQUI e não só no sucesso (issue #3148): o aviso da
   * Central precisa nomear a etapa do FUNIL do dono ("Perdido"), e este é o ponto
   * onde o nome é conhecido — `alvo` já veio da leitura de etapas. Sem propagá-lo,
   * o espelho recusado só teria à mão o passo interno do agente, que é o defeito.
   */
  | { move: false; motivo: "perda_sem_motivo"; passo: string; stageName: string };


export function resolveDestinoDoAgente(
  stages: EstagioCandidato[],
  step: string,
  stageCurrentId: string,
): DestinoDoAgente {
  const target = stages.find((e) => !e.is_archived && e.agent_stage_hint === step);
  if (!target) return { move: false, motivo: "sem_mapeamento", passo: step };
  if (target.id === stageCurrentId) return { move: false, motivo: "ja_esta_la", passo: step };


  const verdict = decideMotivoDaPerda({ etapaDeDestino: target });


  if (!verdict.ok) return { move: false, motivo: "perda_sem_motivo", passo: step, stageName: target.name };
  return { move: true, stageId: target.id, stageName: target.name };
}


export function razaoDaMudancaPeloAgente(stageName: string, step: string): string {
  return `Moved to ${stageName} by the assistant (conversation step "${step}")`;
}

export type { RiskBucket };

import type { SupabaseClient } from "@supabase/supabase-js";

import { logger } from "@/lib/logger";
import { emitLeadActivity } from "@/lib/leads/activity-emitter";
import { registraFalhaDeAtividade } from "@/lib/leads/activity-write-failure";
import { resolveActiveLeadForContact } from "@/lib/leads/active-lead";
import { stageChangeReason } from "@/lib/leads/activity-emitter";
import { podeOperarNoFunil } from "./escopo-de-funil";
import { lerPosicaoDeEntrada } from "@/lib/leads/posicao-de-entrada";

export interface ResultadoDaSincronizacao {
  moveu: boolean;

  motivo:
    | "movido"
    | "sem_mapeamento"
    | "ja_esta_la"
    | "sem_negocio"
    | "ambiguo"
    | "conflito_humano"

    | "fora_do_escopo"

    | "perda_sem_motivo"

    | "campos_obrigatorios"
    | "falha_de_escrita"
    | "indisponivel";
  leadId?: string;
  stageName?: string;
  detalhe?: string;
}


export async function sincronizaEstagioDoAgente(
  admin: SupabaseClient,
  input: {
    organizationId: string;
    contactId: string;
    passo: string;

    escopoDeFunis?: readonly string[];
  },
): Promise<ResultadoDaSincronizacao> {


  const { data: leadRows, error: errorLeads } = await admin
    .from("crm_leads")
    .select(


      "id, organization_id, pipeline_id, stage_id, status, created_at, last_activity_at, custom_fields, won_reason",
    )
    .eq("organization_id", input.organizationId)
    .eq("contact_id", input.contactId);
  if (errorLeads) {
    return { moveu: false, motivo: "indisponivel", detalhe: errorLeads.message };
  }
  const candidates = (leadRows ?? []) as Array<{
    id: string;
    organization_id: string;
    pipeline_id: string;
    stage_id: string;
    status: string;
    created_at: string;
    last_activity_at: string | null;
    custom_fields: Record<string, unknown> | null;
    won_reason: string | null;
  }>;

  const route = resolveActiveLeadForContact(
    candidates.map((c) => ({
      id: c.id,
      organization_id: c.organization_id,
      pipeline_id: c.pipeline_id,
      status: c.status as "open" | "won" | "lost",
      created_at: c.created_at,
      last_activity_at: c.last_activity_at,
    })),
  );
  if (!route.routed) {
    return { moveu: false, motivo: route.reason === "no_open_lead" ? "sem_negocio" : "ambiguo" };
  }
  const lead = candidates.find((c) => c.id === route.leadId)!;



  if (input.escopoDeFunis !== undefined) {
    const verdict = podeOperarNoFunil(input.escopoDeFunis, lead.pipeline_id);
    if (!verdict.permitido) {
      return {
        moveu: false,
        motivo: "fora_do_escopo",
        leadId: lead.id,
        detalhe:
          verdict.motivo === "escopo_vazio"
            ? "no pipeline enabled for this assistant"
            : "the deal is in a pipeline this assistant doesn't look after",
      };
    }
  }

  const { data: stageRows, error: errorStages } = await admin
    .from("crm_stages")



    .select("id, name, agent_stage_hint, is_archived, is_lost, is_won")
    .eq("pipeline_id", lead.pipeline_id);


  if (errorStages) {
    return { moveu: false, motivo: "indisponivel", leadId: lead.id, detalhe: errorStages.message };
  }

  const destination = resolveDestinoDoAgente(
    (stageRows ?? []) as EstagioCandidato[],
    input.passo,
    lead.stage_id,
  );
  if (!destination.move) {
    return {
      moveu: false,
      motivo: destination.motivo,
      leadId: lead.id,

      ...(destination.motivo === "perda_sem_motivo" ? { stageName: destination.stageName } : {}),
    };
  }



  const settings = await settingsDoFunil(admin, lead.pipeline_id);
  const stagesCandidates = (stageRows ?? []) as Array<{
    id: string;
    is_lost?: boolean | null;
    is_won?: boolean | null;
  }>;
  const stageOfDestination = stagesCandidates.find((s) => s.id === destination.stageId);
  const verdictOfFields = validaCamposExigidos({
    lead: lead as unknown as Record<string, unknown>,
    settingsDoFunil: settings,
    camposComAnexo: await camposComAnexo(admin, settings, input.organizationId, lead.id),
    destino: {
      stageId: destination.stageId,
      desfecho: stageOfDestination?.is_won ? "won" : stageOfDestination?.is_lost ? "lost" : null,
    },
  });
  if (verdictOfFields.faltando.length > 0) {
    return {
      moveu: false,
      motivo: "campos_obrigatorios",
      leadId: lead.id,
      detalhe: recusaDeCamposObrigatorios(verdictOfFields.faltando, null).mensagem,


      stageName: destination.stageName,
    };
  }



  const { data: source } = await admin
    .from("crm_stages")
    .select("name")
    .eq("id", lead.stage_id)
    .maybeSingle();

  const serviceOrigin = await observeServiceOrigin(admin, input.organizationId, input.contactId);
  const position = await lerPosicaoDeEntrada(admin, input.organizationId, destination.stageId);
  const { data: updated, error } = await admin
    .from("crm_leads")
    .update({ stage_id: destination.stageId, ...(position === null ? {} : { position_in_stage: position }) })
    .eq("id", lead.id)
    // Trava otimista pelo estágio de ORIGEM: se um humano arrastou o card entre
    // a leitura e a escrita, o agente não atropela a decisão dele.
    .eq("stage_id", lead.stage_id)




    .select("id");
  if (error) {


    const rejection = recusaDeMotivoDaPerdaPeloBanco(error);
    if (rejection) {
      return {
        moveu: false,
        motivo: "perda_sem_motivo",
        leadId: lead.id,
        detalhe: rejection.mensagem,

        stageName: destination.stageName,
      };
    }
    return { moveu: false, motivo: "falha_de_escrita", leadId: lead.id, detalhe: error.message };
  }
  if ((updated ?? []).length === 0) {


    return { moveu: false, motivo: "conflito_humano", leadId: lead.id };
  }



  const activity = await emitLeadActivity(admin, {
    organizationId: input.organizationId,
    leadId: lead.id,
    contactId: input.contactId,
    type: "stage_changed",
    sourceModule: "crm",
    sourceId: lead.id,
    actor: { type: "webhook_source", id: "agent-stage-sync" },
    reason: stageChangeReason(
      (source as { name: string } | null)?.name ?? null,
      destination.stageName,
    ),
    payload: { passo_do_agente: input.passo, de: lead.stage_id, para: destination.stageId },
  });
  if (!activity.ok) {
    await registraFalhaDeAtividade(admin, {
      organizationId: input.organizationId,
      leadId: lead.id,
      tipo: "stage_changed",
      origem: "lib/leads/agent-stage-sync",
      erro: activity.error,
    });
  }


  const { error: errorEvent } = await admin.rpc("emit_event" as never, {
    p_event_type: "lead.stage_changed",
    p_entity_kind: "crm_lead",
    p_entity_id: lead.id,
    p_payload: {
      service_origin: serviceOrigin,
      pipeline_id: lead.pipeline_id,
      from_stage_id: lead.stage_id,
      to_stage_id: destination.stageId,
      status: lead.status,
    },


    p_metadata: { actor_kind: "ai", source: "agent-stage-sync", passo_do_agente: input.passo },
    p_organization_id: input.organizationId,
  });
  if (errorEvent) {
    logger.error("[agent-stage-sync] emit_event lead.stage_changed falhou", {
      lead_id: lead.id,
      organization_id: input.organizationId,
      error: errorEvent.message,
    });
  }

  return { moveu: true, motivo: "movido", leadId: lead.id, stageName: destination.stageName };
}
