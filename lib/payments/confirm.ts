
import type { SupabaseClient } from "@supabase/supabase-js";

import { ApiError } from "@/lib/api/types";
import { logger } from "@/lib/logger";
import { emitLeadActivity } from "@/lib/leads/activity-emitter";
import { closeRequest } from "@/lib/leads/closing";
import { formatCents } from "@/lib/money";

import { RECEIPT_COLUMNS, type Receipt } from "./record";
import { PROVIDER_NAME, isReceiptProvider, type ReceiptStatus } from "./vocabulary";

export type NoTransitionReason =
  | "sem_negocio"
  | "negocio_encerrado"
  | "sem_etapa_de_ganho"
  | "ja_esta_la"
  | "campos_obrigatorios"
  | "conflito_humano"
  | "falha_de_escrita";

export type TransitionVerdict =
  | { moveu: true }
  /** `detalhe` só em `campos_obrigatorios`: a frase do que falta, a mesma do 422 das rotas. */
  | { moveu: false; motivo: NoTransitionReason; detalhe?: string };

export type ConfirmationResult =
  | { ok: true; efeito: "pago"; recebimento: Receipt; movido: TransitionVerdict }

  | { ok: true; efeito: "duplicado"; status: ReceiptStatus }

  | { ok: true; efeito: "valor_divergente" }

  | { ok: true; efeito: "id_ja_usado" }
  | { ok: false; code: "internal_error"; message: string; status: 500 };

export type NoticeReceipt = Receipt & { aviso_token_hash: string };

/**
 * A linha que o aviso diz ser dele — pelo id que veio NA URL, nunca por um dado
 * que outra empresa consiga escrever.
 */
export async function readNoticeReceipt(
  admin: SupabaseClient,
  provider: string,
  receiptId: string,
): Promise<{ ok: true; recebimento: NoticeReceipt | null } | { ok: false }> {
  const { data, error } = await admin
    .from("payment_receipts")
    .select(`${RECEIPT_COLUMNS}, aviso_token_hash:notification_token_hash`)
    .eq("id", receiptId)
    .eq("provider", provider)
    .maybeSingle();
  if (error) {
    logger.error("[pagamentos.confirmar] recebimento ilegível", { provedor: provider, codigo: error.code ?? null });
    return { ok: false };
  }
  const row = (data as unknown as NoticeReceipt | null) ?? null;
  if (!row) return { ok: true, recebimento: null };
  const statusBack: Record<string, ReceiptStatus> = { pending: "pendente", paid: "paga", expired: "expirada", cancelled: "cancelada", refunded: "estornada" };
  return { ok: true, recebimento: { ...row, status: statusBack[row.status] ?? row.status } };
}

export async function confirmPayment(
  admin: SupabaseClient,
  entry: {
    recebimento: Receipt;

    idNoProvedor: string;

    valorAvisadoCents: number | null;
    quando: Date;
  },
): Promise<ConfirmationResult> {
  const { recebimento: receipt, quando: when } = entry;


  if (receipt.status !== "pendente") {
    return { ok: true, efeito: "duplicado", status: receipt.status };
  }



  if (entry.valorAvisadoCents !== receipt.valor_cents) {
    logger.warn("[pagamentos.confirmar] valor do aviso diverge do registrado; nada marcado", {
      organization_id: receipt.organization_id,
      recebimento_id: receipt.id,
      com_valor: entry.valorAvisadoCents !== null,
    });
    return { ok: true, efeito: "valor_divergente" };
  }


  const paidAt = when.toISOString();
  const { data: updated, error: errorOfUpdate } = await admin
    .from("payment_receipts")
    .update({ status: "paid", paid_at: paidAt, external_id: entry.idNoProvedor })
    .eq("id", receipt.id)
    .eq("organization_id", receipt.organization_id)
    .eq("status", "pending")
    .select("id");
  if (errorOfUpdate) {
    if (errorOfUpdate.code === "23505") {
      logger.warn("[pagamentos.confirmar] pagamento do provedor já confirmou outro recebimento", {
        organization_id: receipt.organization_id,
        recebimento_id: receipt.id,
      });
      return { ok: true, efeito: "id_ja_usado" };
    }
    logger.error("[pagamentos.confirmar] pagamento não marcado", {
      organization_id: receipt.organization_id,
      provedor: receipt.provedor,
      codigo: errorOfUpdate.code ?? null,
    });
    return { ok: false, code: "internal_error", message: "Couldn't mark the payment.", status: 500 };
  }
  if ((updated ?? []).length === 0) {
    // Outra entrega do MESMO evento ganhou a corrida entre a leitura e a

    return { ok: true, efeito: "duplicado", status: "paga" };
  }

  const paid: Receipt = { ...receipt, status: "paga", pago_em: paidAt, external_id: entry.idNoProvedor };
  const moved = await moveToWon(admin, paid);
  await registerInTimeline(admin, paid, moved);

  return { ok: true, efeito: "pago", recebimento: paid, movido: moved };
}


const ACTOR_OF_NOTICE = { type: "webhook_source", id: "pagamentos" } as const;

async function moveToWon(admin: SupabaseClient, receipt: Receipt): Promise<TransitionVerdict> {
  if (!receipt.lead_id) return { moveu: false, motivo: "sem_negocio" };

  const { data: leadRaw, error: errorOfLead } = await admin
    .from("crm_leads")
    .select("id, status")
    .eq("organization_id", receipt.organization_id)
    .eq("id", receipt.lead_id)
    .maybeSingle();
  if (errorOfLead) {
    logger.warn("[pagamentos.confirmar] negócio ilegível", {
      organization_id: receipt.organization_id,
      codigo: errorOfLead.code ?? null,
    });
    return { moveu: false, motivo: "falha_de_escrita" };
  }
  const lead = leadRaw as { id: string; status: string } | null;
  if (!lead) return { moveu: false, motivo: "sem_negocio" };
  if (lead.status !== "open") return { moveu: false, motivo: "negocio_encerrado" };

  try {
    const { jaEstava: alreadyWas } = await closeRequest(
      admin,
      { organization_id: receipt.organization_id, actor: ACTOR_OF_NOTICE, requestId: `pagamento:${receipt.id}` },
      { leadId: lead.id, desfecho: "won", travaOtimista: true, payloadNaTimeline: { recebimento_id: receipt.id } },
    );
    return alreadyWas ? { moveu: false, motivo: "ja_esta_la" } : { moveu: true };
  } catch (err) {
    if (err instanceof ApiError) {

      if (err.code === "pipeline_no_won_stage") return { moveu: false, motivo: "sem_etapa_de_ganho" };
      if (err.code === "not_found") return { moveu: false, motivo: "sem_negocio" };
      if (err.code === "state_conflict") return { moveu: false, motivo: "conflito_humano" };
      if (err.code === "required_fields_missing") {
        logger.warn("[pagamentos.confirmar] funil exige campos para ganhar; card não movido", {
          organization_id: receipt.organization_id,
          lead_id: lead.id,
        });
        return { moveu: false, motivo: "campos_obrigatorios", detalhe: err.message };
      }
    }
    logger.warn("[pagamentos.confirmar] ganho não gravado", {
      organization_id: receipt.organization_id,
      lead_id: lead.id,
      codigo: err instanceof ApiError ? err.code : null,
    });
    return { moveu: false, motivo: "falha_de_escrita" };
  }
}


async function registerInTimeline(
  admin: SupabaseClient,
  receipt: Receipt,
  moved: TransitionVerdict,
): Promise<void> {
  if (!receipt.lead_id) return;
  const value = formatCents(receipt.valor_cents, receipt.moeda);
  const nameOfProvider = isReceiptProvider(receipt.provedor)
    ? PROVIDER_NAME[receipt.provedor]
    : receipt.provedor;
  const suffix = moved.moveu
    ? " · deal marked as won"
    : moved.motivo === "campos_obrigatorios" && moved.detalhe
      ? ` · deal not moved: ${moved.detalhe}`
      : "";
  const r = await emitLeadActivity(admin, {
    organizationId: receipt.organization_id,
    leadId: receipt.lead_id,
    type: "payment_confirmed",
    sourceModule: "pagamentos",
    sourceId: receipt.id,
    actor: { type: "webhook_source", id: "pagamentos" },

    reason: `Payment confirmed by the ${nameOfProvider} notification — ${value}${suffix}`,
    payload: {
      recebimento_id: receipt.id,
      provedor: receipt.provedor,
      external_id: receipt.external_id,
      valor_cents: receipt.valor_cents,
      moeda: receipt.moeda,
      movimento: moved,
    },
  });
  if (!r.ok) {

    logger.warn("[pagamentos.confirmar] atividade não gravada", {
      organization_id: receipt.organization_id,
      lead_id: receipt.lead_id,
    });
  }
}
