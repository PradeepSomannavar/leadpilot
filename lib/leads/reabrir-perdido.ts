/** O NEGÓCIO PERDIDO ONTEM NÃO VIROU CARD VAZIO HOJE (#4076). */
import type { SupabaseClient } from "@supabase/supabase-js";

import { logger } from "@/lib/logger";

import { emitLeadActivity } from "./activity-emitter";
import { diasParaReabrirPerdido, perdidoDentroDaJanela } from "./janela-do-perdido";
import { modoDeReabertura } from "./reabertura";

/** O que a reabertura devolve para quem chamou — para o log e para a timeline. */
export interface ReaberturaDoPerdido {
  leadId: string;
  /** Etapa para onde o card voltou. */
  stageId: string;
  /** Janela que autorizou a reabertura, em dias. */
  dias: number;
  /** Etapa de onde o negócio tinha morrido (a do `lost_from_stage_id`). */
  etapaDaPerda: string | null;
  /** Quando ele morreu — vai para a timeline como "quando". */
  perdidoEm: string | null;
}

/** O que a reabertura precisa saber; nomes iguais aos do nascimento. */
export interface DadosDaReabertura {
  organizationId: string;
  contactId: string;
  conversationId: string;
  /** O funil onde o card nasceria — é dele que sai a opção. */
  pipelineId: string;
  /** A etapa de entrada já validada — o destino quando a de origem não vale. */
  stageIdDeEntrada: string;
  /** Injetável para o teste medir a janela sem depender do relógio. */
  agora?: Date;
}

/** Reabre o perdido recente do contato NESTE funil, ou devolve `null`. */
export async function reabrirPerdidoRecente(
  db: SupabaseClient,
  dados: DadosDaReabertura,
): Promise<ReaberturaDoPerdido | null> {
  const { organizationId, contactId, conversationId, pipelineId } = dados;
  const agora = dados.agora ?? new Date();

  // ── 1 · a opção deste funil ────────────────────────────────────────────
  const { data: funil, error: erroDoFunil } = await db
    .from("crm_pipelines")
    .select("settings")
    .eq("organization_id", organizationId)
    .eq("id", pipelineId)
    .maybeSingle();
  if (erroDoFunil) {
    logger.warn("[reabrir-perdido] leitura da opção do funil falhou — nasce card novo", {
      organization_id: organizationId,
      pipeline_id: pipelineId,
      error: erroDoFunil.message.slice(0, 120),
    });
    return null;
  }

  const settings = (funil as { settings?: Record<string, unknown> } | null)?.settings;
  const dias = diasParaReabrirPerdido(settings);
  if (dias === null) return null;

  // `settings.reabertura = "novo_negocio"` é a decisão explícita deste funil
  // sobre "negócio encerrado que volta":
  if (modoDeReabertura(settings) === "novo_negocio") return null;

  // O filtro de organização não é decoração: sem ele o card de outro tenant
  // seria reaberto para o contato errado (duas empresas podem ter contatos com …
  const { data: candidato, error: erroDaBusca } = await db
    .from("crm_leads")
    .select("id, stage_id, lost_from_stage_id, lost_reason, closed_at")
    .eq("organization_id", organizationId)
    .eq("contact_id", contactId)
    .eq("pipeline_id", pipelineId)
    .eq("status", "lost")
    .order("closed_at", { ascending: false })
    .limit(1)
    .maybeSingle();
  if (erroDaBusca) {
    logger.warn("[reabrir-perdido] busca do perdido falhou — nasce card novo", {
      organization_id: organizationId,
      contact_id: contactId,
      pipeline_id: pipelineId,
      error: erroDaBusca.message.slice(0, 120),
    });
    return null;
  }
  if (!candidato) return null;

  const perdido = candidato as {
    id: string;
    stage_id: string;
    lost_from_stage_id: string | null;
    lost_reason: string | null;
    closed_at: string | null;
  };
  if (!perdidoDentroDaJanela(perdido.closed_at, dias, agora)) return null;

  // A etapa de onde ele saiu é a resposta certa — é o que a issue pede. Ela
  // pode ter sido arquivada ou apagada desde então;
  const etapaDeVolta = await etapaDeVoltaValida(
    db,
    organizationId,
    pipelineId,
    perdido,
    dados.stageIdDeEntrada,
  );

  // O `.eq("status", "lost")` é a trava de concorrência: duas mensagens
  // simultâneas passam as duas pela busca acima, e só a primeira
  const { data: linhas, error: erroDaEscrita } = await db
    .from("crm_leads")
    .update({ stage_id: etapaDeVolta })
    .eq("organization_id", organizationId)
    .eq("id", perdido.id)
    .eq("status", "lost")
    .select("id")
    .maybeSingle();
  if (erroDaEscrita) {
    logger.warn("[reabrir-perdido] reabertura falhou — nasce card novo", {
      organization_id: organizationId,
      lead_id: perdido.id,
      error: erroDaEscrita.message.slice(0, 120),
    });
    return null;
  }
  if (!linhas) {
    // Alguém reabriu entre a busca e a escrita (ou o card deixou de ser
    // perdido).
    logger.info("[reabrir-perdido] o card deixou de estar perdido durante a escrita", {
      organization_id: organizationId,
      lead_id: perdido.id,
    });
    return null;
  }

  // Sem esta linha o card voltaria a `aberto` sozinho, e quem abre o dossiê
  // não saberia que foi a mensagem do contato (e não uma pessoa arrastando). …
  const registro = await emitLeadActivity(db, {
    organizationId,
    leadId: perdido.id,
    contactId,
    type: "lead_reopened",
    // `canal.ingest` pelo mesmo motivo do nascimento: o que importa é o QUE
    // originou (a mensagem do contato), não por onde ela entrou.
    sourceModule: "canal.ingest",
    sourceId: conversationId,
    actor: { type: "webhook_source", id: "canal-inbound" },
    reason: `lost deal reopened by the contact's message (within the ${dias}-day window)`,
    payload: {
      conversation_id: conversationId,
      // De onde ele saiu, quando morreu e por quê: o gatilho zera
      // `lost_from_stage_id` ao reabrir (0426), então esta linha é a memória …
      etapa_da_perda: perdido.lost_from_stage_id ?? perdido.stage_id,
      etapa_de_volta: etapaDeVolta,
      perdido_em: perdido.closed_at,
      lost_reason: perdido.lost_reason,
      janela_dias: dias,
    },
  });
  if (!registro.ok) {
    // O card voltou e é o que importa; a linha da timeline falhou. Devolver
    // erro faria quem chamou criar um card novo EM CIMA do reaberto.
    logger.warn("reabrir-perdido: atividade não registrada", {
      organization_id: organizationId,
      lead_id: perdido.id,
      error: registro.error?.slice(0, 120),
    });
  }

  return {
    leadId: perdido.id,
    stageId: etapaDeVolta,
    dias,
    etapaDaPerda: perdido.lost_from_stage_id ?? perdido.stage_id,
    perdidoEm: perdido.closed_at,
  };
}

/**
 * A etapa para onde o card volta: a de origem da perda, se ela ainda recebe
 * card aberto; senão a de entrada do funil.
 */
async function etapaDeVoltaValida(
  db: SupabaseClient,
  organizationId: string,
  pipelineId: string,
  perdido: { lost_from_stage_id: string | null },
  etapaDeEntrada: string,
): Promise<string> {
  if (perdido.lost_from_stage_id) {
    const { data: etapa } = await db
      .from("crm_stages")
      .select("id")
      .eq("organization_id", organizationId)
      .eq("pipeline_id", pipelineId)
      .eq("id", perdido.lost_from_stage_id)
      .eq("is_archived", false)
      .eq("is_won", false)
      .eq("is_lost", false)
      .maybeSingle();
    if (etapa?.id) return etapa.id as string;
  }
  return etapaDeEntrada;
}
