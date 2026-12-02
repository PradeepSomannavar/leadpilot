import type { SupabaseClient } from "@supabase/supabase-js";

import { ApiError } from "@/lib/api/types";
import { logger } from "@/lib/logger";

export type DesfechoDaCaptacao = "criado" | "duplicado" | "recusado" | "atualizado";

export type MotivoDaRecusa =
  | "sem_campo_mapeavel"
  | "assinatura_invalida"
  | "assinatura_indecifravel"
  | "erro_ao_criar_lead"
  | "recusa_da_regra"
  | "erro_inesperado"
  | "campo_numerico_invalido"
  | "lead_ads_sem_respostas"
  | "lead_ads_busca_falhou"
  | "lead_ads_fonte_pausada";

export const MOTIVO_DA_RECUSA_LABEL: Record<MotivoDaRecusa, string> = {
  sem_campo_mapeavel:
    "The submission didn't include a recognizable name, phone, or email — check the field names in your form.",
  assinatura_invalida:
    "The signature didn't match. Whoever sent it didn't use the secret configured for this source.",
  assinatura_indecifravel:
    "This source's signing secret couldn't be read on this installation, so nothing comes in through it. Set up the signature again on the source.",
  erro_ao_criar_lead:
    "The data arrived, but the lead couldn't be created — check that the source's pipeline and stage still exist.",
  recusa_da_regra:
    "The data arrived, but the required-fields rule rejected the deal: the pipeline stage requires a field the form didn't send.",
  erro_inesperado:
    "The data arrived, but creating the deal failed for another reason — it's not the source's pipeline or stage.",
  campo_numerico_invalido:
    "A numeric answer did not use a format accepted by the form. Make sure the field contains only numbers and use BRL format for currency questions.",
  lead_ads_sem_respostas:
    "Meta's notice arrived without the form answers, and answer lookup is turned off for this source. Paste the page token and turn on the lookup so the next ones come in.",
  lead_ads_busca_falhou:
    "Looking up the answers on Meta failed: the token may have expired, lack leads permission, or Meta didn't respond. Check the page token on this source.",
  lead_ads_fonte_pausada:
    "Meta reported a lead from this source's page, but the source is paused. Reactivate it so the next ones come in.",
};

export function motivoDaRecusaDaCriacao(errorLocal: unknown): MotivoDaRecusa {
  const codeLocal = errorLocal instanceof ApiError ? errorLocal.code : "";
  if (codeLocal === "required_fields_missing") return "recusa_da_regra";
  if (codeLocal === "not_found" || codeLocal === "stage_pipeline_mismatch") return "erro_ao_criar_lead";
  return "erro_inesperado";
}

export interface CaptacaoParaRegistrar {
  organizationId: string;
  webhookSourceId: string | null;
  sourceName: string;
  leadId?: string | null;
  contactId?: string | null;
  outcome: DesfechoDaCaptacao;
  rejectReason?: MotivoDaRecusa | null;
  capturedName?: string | null;
  capturedPhone?: string | null;
  capturedEmail?: string | null;
  fields?: Record<string, unknown>;
  utm?: Record<string, string>;
  remoteIp?: string | null;
  userAgent?: string | null;
  origin?: string | null;
  requestId?: string | null;
}

const MAX_SIZE_OF_VALUE = 2000;
const MAX_FIELDS = 60;

export function limitarCampos(entry: Record<string, unknown>): Record<string, unknown> {
  const output: Record<string, unknown> = {};
  let n = 0;
  for (const [key, value] of Object.entries(entry)) {
    if (n >= MAX_FIELDS) break;
    n += 1;
    output[key] = limitValue(value);
  }
  return output;
}

function limitValue(valueLocal: unknown): unknown {
  if (typeof valueLocal === "string") {
    return valueLocal.length > MAX_SIZE_OF_VALUE
      ? `${valueLocal.slice(0, MAX_SIZE_OF_VALUE)}…`
      : valueLocal;
  }
  if (valueLocal === null || valueLocal === undefined || typeof valueLocal !== "object") return valueLocal;

  let serialized: string | undefined;
  try {
    serialized = JSON.stringify(valueLocal);
  } catch {
    return "[non-serializable value]";
  }
  if (serialized === undefined) return "[non-serializable value]";
  return serialized.length > MAX_SIZE_OF_VALUE
    ? `${serialized.slice(0, MAX_SIZE_OF_VALUE)}…`
    : valueLocal;
}

export function origemDaPagina(headers: Headers): string | null {
  const origin = headers.get("origin");
  if (origin && origin !== "null") return origin.slice(0, 500);
  const referer = headers.get("referer");
  if (!referer) return null;
  const withoutQuery = referer.split("?")[0] ?? referer;
  return withoutQuery.slice(0, 500);
}

export async function registrarCaptacao(
  admin: SupabaseClient,
  capture: CaptacaoParaRegistrar,
): Promise<void> {
  const row = {
    organization_id: capture.organizationId,
    webhook_source_id: capture.webhookSourceId,
    source_name: capture.sourceName,
    lead_id: capture.leadId ?? null,
    contact_id: capture.contactId ?? null,
    outcome: capture.outcome,
    reject_reason: capture.rejectReason ?? null,
    captured_name: capture.capturedName ?? null,
    captured_phone: capture.capturedPhone ?? null,
    captured_email: capture.capturedEmail ?? null,
    fields: limitarCampos(capture.fields ?? {}),
    utm: capture.utm ?? {},
    remote_ip: capture.remoteIp ?? null,
    user_agent: capture.userAgent?.slice(0, 500) ?? null,
    origin: capture.origin ?? null,
    request_id: capture.requestId ?? null,
  };
  const { error } = await admin.from("webhook_lead_captures").insert(row);
  if (!error) return;

  logger.error("[webhooks.captacao] não foi possível registrar o histórico da captação", {
    organizationId: capture.organizationId,
    webhookSourceId: capture.webhookSourceId,
    outcome: capture.outcome,
    errorCode: error.code,
    errorMessage: error.message,
  });
}
