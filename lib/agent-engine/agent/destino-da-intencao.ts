import type { SupabaseClient } from "@supabase/supabase-js";

import type { HandlerCtx } from "@/lib/api/handlers/types";
import { ApiError } from "@/lib/api/types";
import { abreCardAdicionalNoFunil } from "@/lib/leads/abre-card-adicional";
import { resolveActiveLeadForContact, type LeadCandidate } from "@/lib/leads/active-lead";
import {
  COLUNAS_DA_ORIGEM,
  transfereParaOFunil,
  type OrigemDaTransferencia,
} from "@/lib/leads/transfere-para-o-funil";
import { openDestinationRejectedNotice } from "./aviso-de-destino-recusado";

export type DestinationStatus =

  | "sem_destino"
  /** Nenhum negócio aberto do contato: não há card a mover. */
  | "sem_negocio"
  /** Dois negócios empatados: mover um seria chute (§3.2). */
  | "nao_roteado"
  /** O card já está no funil destino — nada a fazer, sem retroceder. */
  | "ja_no_destino"
  /**
   * O contato JÁ tem outro negócio aberto no funil destino: transferir criaria
   * o segundo card do mesmo cliente no mesmo funil. Não se move nada.
   */
  | "destino_ocupado"
  | "transferido"
  /**
   * O contato já tem card num OUTRO funil de produto (e nenhum no de entrada):
   * consórcio e investimentos são produtos distintos, então nasce um segundo
   * card no destino e o do outro produto fica como está (nada é encerrado).
   */
  | "card_adicional"
  /**
   * Todos os cards abertos são de outros produtos, mas o contato JÁ PASSOU pelo
   * destino (ganhou ou perdeu lá): não nasce outro card de venda do mesmo
   * produto a cada mensagem — a regra do ramo sem card aberto (#2799).
   */
  | "ja_passou_pelo_destino"
  /**
   * Contato bloqueado (pediu para parar) ou anonimizado: não ganha card novo.
   * O pedido de parar encerra só os negócios ABERTOS; o ganho que fica é
   * justamente o que o ramo de "cliente que já comprou" lê (#2799).
   */
  | "contato_bloqueado"
  /** A transferência recusou (`stage_pipeline_mismatch`, etapa, etc.). */
  | "recusado";

export interface DestinationResult {
  status: DestinationStatus;
  error?: string;
  origemId?: string;
  cloneId?: string;
}

export interface IntentDestinationDeps {
  admin: SupabaseClient;
  organizationId: string;

  contactId: string;
  destinoPipelineId: string;
  destinoStageId: string | null;
  handlerCtx: HandlerCtx;

  funisDeProduto?: string[];
}


export async function routerProductPipelines(
  admin: SupabaseClient,
  organizationId: string,
  routerId: string,
): Promise<string[]> {
  const { data, error } = await admin
    .from("ai_router_members")
    .select("pipeline_id")
    .eq("organization_id", organizationId)
    .eq("router_id", routerId)
    .not("pipeline_id", "is", null);


  if (error) return [];
  const ids = ((data ?? []) as Array<{ pipeline_id: string | null }>).map((m) => m.pipeline_id);
  return [...new Set(ids.filter((id): id is string => id !== null))];
}


export async function applyIntentDestination(
  deps: IntentDestinationDeps,
): Promise<DestinationResult> {
  const { data, error } = await deps.admin
    .from("crm_leads")
    .select(`${COLUNAS_DA_ORIGEM}, last_activity_at`)
    .eq("organization_id", deps.organizationId)
    .eq("contact_id", deps.contactId)
    .eq("status", "open");
  if (error) return { status: "recusado", error: error.message };

  const open = ((data ?? []) as unknown as OrigemDaTransferencia[]).map(
    (row) => row as OrigemDaTransferencia & LeadCandidate,
  );
  const pipelinesOfProduct = deps.funisDeProduto ?? [];
  if (open.length === 0) {


    const won = await dealWonInOtherProduct(deps, pipelinesOfProduct);
    if (won === null) return { status: "sem_negocio" };
    return opensAdditional(deps, won);
  }



  const inDestination = open.filter((rowLocal) => rowLocal.pipeline_id === deps.destinoPipelineId);
  if (inDestination.length > 0) {

    if (open.length === 1) return { status: "ja_no_destino", origemId: inDestination[0]!.id };
    return { status: "destino_ocupado", origemId: inDestination[0]!.id };
  }



  const inInput = open.filter((rowLocal2) => !pipelinesOfProduct.includes(rowLocal2.pipeline_id));
  if (inInput.length === 0) {


    const { data: inDestinationClosed, error: destinationErr } = await deps.admin
      .from("crm_leads")
      .select("id")
      .eq("organization_id", deps.organizationId)
      .eq("contact_id", deps.contactId)
      .eq("pipeline_id", deps.destinoPipelineId)
      .limit(1);
    if (destinationErr) return { status: "recusado", error: destinationErr.message };
    const closed = ((inDestinationClosed ?? []) as Array<{ id: string }>)[0];
    if (closed !== undefined) return { status: "ja_passou_pelo_destino", origemId: closed.id };
    return opensAdditional(deps, moreRecent(open));
  }

  const target = resolveActiveLeadForContact(inInput);
  if (!target.routed) {
    return { status: "nao_roteado", error: target.reason };
  }

  const origin = inInput.find((rowLocal3) => rowLocal3.id === target.leadId);
  if (origin === undefined) return { status: "sem_negocio" };

  const transfer = await transfereParaOFunil(
    deps.admin,
    deps.organizationId,
    deps.handlerCtx,
    origin,
    deps.destinoPipelineId,
    deps.destinoStageId,
    "Moved to another pipeline by the intent router",
  ).catch(


    (err: unknown): { ok: false; error: string } => {
      if (err instanceof ApiError && err.code === "required_fields_missing") {
        return { ok: false, error: err.code };
      }
      throw err;
    },
  );
  if (!transfer.ok) {
    await openDestinationRejectedNotice(deps.admin, {
      organizationId: deps.organizationId,
      leadId: origin.id,
      motivo: transfer.error,
    });
    return { status: "recusado", error: transfer.error, origemId: origin.id };
  }
  return {
    status: "transferido",
    origemId: origin.id,
    cloneId: String(transfer.clone.id ?? ""),
  };
}

function moreRecent<T extends LeadCandidate>(rows: T[]): T {
  const instant = (l: LeadCandidate) => {
    const t = new Date(l.last_activity_at ?? l.created_at).getTime();
    return Number.isFinite(t) ? t : 0;
  };
  return [...rows].sort((a, b) => instant(b) - instant(a))[0]!;
}


async function dealWonInOtherProduct(
  deps: IntentDestinationDeps,
  pipelinesOfProductLocal: string[],
): Promise<(OrigemDaTransferencia & LeadCandidate) | null> {
  if (pipelinesOfProductLocal.length === 0) return null;
  const { data, error } = await deps.admin
    .from("crm_leads")
    .select(`${COLUNAS_DA_ORIGEM}, last_activity_at`)
    .eq("organization_id", deps.organizationId)
    .eq("contact_id", deps.contactId)
    .in("pipeline_id", pipelinesOfProductLocal);
  if (error) return null;

  const rowsLocal = ((data ?? []) as unknown as OrigemDaTransferencia[]).map(
    (rowLocal4) => rowLocal4 as OrigemDaTransferencia & LeadCandidate,
  );
  if (rowsLocal.some((rowLocal5) => rowLocal5.pipeline_id === deps.destinoPipelineId)) return null;
  const wonLocal = rowsLocal.filter((rowLocal6) => rowLocal6.status === "won");
  return wonLocal.length === 0 ? null : moreRecent(wonLocal);
}


async function opensAdditional(
  deps: IntentDestinationDeps,
  base: OrigemDaTransferencia,
): Promise<DestinationResult> {


  const { data: contact, error: contactErr } = await deps.admin
    .from("contacts")
    .select("is_blocked, is_anonymized")
    .eq("organization_id", deps.organizationId)
    .eq("id", deps.contactId)
    .maybeSingle();
  if (contactErr) return { status: "recusado", error: contactErr.message, origemId: base.id };
  const flags = contact as { is_blocked: boolean; is_anonymized: boolean } | null;
  if (flags === null || flags.is_blocked || flags.is_anonymized) {
    return { status: "contato_bloqueado", origemId: base.id };
  }

  const openLocal = await abreCardAdicionalNoFunil(
    deps.admin,
    deps.organizationId,
    deps.handlerCtx,
    base,
    deps.destinoPipelineId,
    deps.destinoStageId,
  ).catch((err: unknown): { ok: false; error: string } => {


    if (err instanceof ApiError && err.code === "required_fields_missing") {
      return { ok: false, error: err.code };
    }
    throw err;
  });
  if (!openLocal.ok) {
    await openDestinationRejectedNotice(deps.admin, {
      organizationId: deps.organizationId,
      leadId: base.id,
      motivo: openLocal.error,
    });
    return { status: "recusado", error: openLocal.error, origemId: base.id };
  }
  return { status: "card_adicional", origemId: base.id, cloneId: String(openLocal.card.id ?? "") };
}
