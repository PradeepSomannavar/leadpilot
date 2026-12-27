
import type { SupabaseClient } from "@supabase/supabase-js";

import { logger } from "@/lib/logger";
import { DEFAULT_CURRENCY } from "@/lib/money";

import { newNoticeToken } from "./subscription";
import { MAX_VALUE_CENTS, type ReceiptProvider, type ReceiptStatus } from "./vocabulary";

export interface Receipt {
  id: string;
  organization_id: string;

  conversation_id: string | null;
  lead_id: string | null;
  provedor: string;
  external_id: string | null;
  valor_cents: number;
  moeda: string;
  status: ReceiptStatus;
  pago_em: string | null;
}

export const RECEIPT_COLUMNS: string = [
  "id",
  "organization_id",
  "conversation_id",
  "lead_id",
  "provedor:provider",
  "external_id",
  "valor_cents:amount_cents",
  "moeda:currency",
  "status",
  "pago_em:paid_at",
].join(", ");

export interface RegistrationInput {
  organizationId: string;
  conversationId: string;
  provedor: ReceiptProvider;
  valorCents: number;
  moeda?: string;
}

export type RegistrationResult =
  /** `token` é o texto do segredo: vai na URL entregue AGORA e não é guardado. */
  | { ok: true; recebimento: Receipt; token: string }
  | {
      ok: false;
      code: "validation_failed" | "not_found" | "internal_error";
      message: string;
      status: 404 | 422 | 500;
      details?: unknown;
    };

export async function registerReceipt(
  admin: SupabaseClient,
  entry: RegistrationInput,
): Promise<RegistrationResult> {
  const currency = (entry.moeda ?? DEFAULT_CURRENCY).toUpperCase();
  if (!Number.isInteger(entry.valorCents) || entry.valorCents <= 0 || entry.valorCents > MAX_VALUE_CENTS) {
    return refusal("validation_failed", 422, "The amount must be greater than zero and within the limit.", {
      campo: "valor_cents",
      limite: MAX_VALUE_CENTS,
    });
  }

  const { data: conversationRaw, error: errorOfConversation } = await admin
    .from("conversations")
    .select("id, contact_id")
    .eq("organization_id", entry.organizationId)
    .eq("id", entry.conversationId)
    .maybeSingle();
  if (errorOfConversation) {
    logger.error("[pagamentos.registrar] conversa ilegível", {
      organization_id: entry.organizationId,
      codigo: errorOfConversation.code ?? null,
    });
    return refusal("internal_error", 500, "Couldn't read the conversation.");
  }
  const conversation = conversationRaw as { id: string; contact_id: string | null } | null;
  if (!conversation) return refusal("not_found", 404, "Conversation not found.");



  const leadId = await dealOpenUnique(admin, entry.organizationId, conversation.contact_id);

  const { token, hash } = newNoticeToken();
  const { data: inserted, error: errorOfInsert } = await admin
    .from("payment_receipts")
    .insert({
      organization_id: entry.organizationId,
      conversation_id: conversation.id,
      lead_id: leadId,
      provider: entry.provedor,
      notification_token_hash: hash,
      amount_cents: entry.valorCents,
      currency,
      status: "pending",
    })
    .select(RECEIPT_COLUMNS)
    .single();
  if (errorOfInsert || !inserted) {
    logger.error("[pagamentos.registrar] recebimento não gravado", {
      organization_id: entry.organizationId,
      provedor: entry.provedor,
      codigo: errorOfInsert?.code ?? null,
    });
    return refusal("internal_error", 500, "Couldn't record the payment.");
  }
  const row = inserted as unknown as Receipt;
  const statusBack: Record<string, ReceiptStatus> = { pending: "pendente", paid: "paga", expired: "expirada", cancelled: "cancelada", refunded: "estornada" };
  return { ok: true, recebimento: { ...row, status: statusBack[row.status] ?? row.status }, token };
}

async function dealOpenUnique(
  admin: SupabaseClient,
  organizationId: string,
  contactId: string | null,
): Promise<string | null> {
  if (!contactId) return null;
  const { data, error } = await admin
    .from("crm_leads")
    .select("id")
    .eq("organization_id", organizationId)
    .eq("contact_id", contactId)
    .eq("status", "open")
    .limit(2);
  if (error) {


    logger.warn("[pagamentos.registrar] negócio aberto ilegível", {
      organization_id: organizationId,
      codigo: error.code ?? null,
    });
    return null;
  }
  const ids = (data ?? []) as Array<{ id: string }>;
  return ids.length === 1 ? ids[0]!.id : null;
}

function refusal(
  code: "validation_failed" | "not_found" | "internal_error",
  status: 404 | 422 | 500,
  message: string,
  details?: unknown,
): RegistrationResult {
  return { ok: false, code, message, status, ...(details === undefined ? {} : { details }) };
}
