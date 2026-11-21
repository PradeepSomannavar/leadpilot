/**
 * O REGISTRO DURÁVEL de cada formulário que chegou — o que a tela "Leads
 * recebidos" lê.
 */
import type { SupabaseClient } from "@supabase/supabase-js";

import { ApiError } from "@/lib/api/types";
import { logger } from "@/lib/logger";

/** No que a captação deu. */
export type DesfechoDaCaptacao = "criado" | "duplicado" | "recusado" | "atualizado";

/**
 * Por que uma captação foi recusada. Vocabulário só do TypeScript — a coluna
 * NÃO tem CHECK de propósito:
 */
export type MotivoDaRecusa =
  | "sem_campo_mapeavel"
  | "assinatura_invalida"
  | "assinatura_indecifravel"
  | "erro_ao_criar_lead"
  /** A régua de campos obrigatórios barrou a criação (#2297, caminho 4). */
  | "recusa_da_regra"
  /** Recusa que não é nem do funil nem da etapa da fonte — o rótulo não mente. */
  | "erro_inesperado"
  | "campo_numerico_invalido"
  /** Formulário da Meta (#3768): o aviso veio sem as respostas e a busca está desligada. */
  | "lead_ads_sem_respostas"
  /** Formulário da Meta: a busca das respostas falhou (token, permissão, tempo). */
  | "lead_ads_busca_falhou"
  /** Formulário da Meta: a fonte dona da página está pausada. */
  | "lead_ads_fonte_pausada";

/** O que a tela mostra para cada motivo, em português de gente. */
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

/** O motivo CERTO para uma recusa de `createLeadHandler` (#2297, caminho 4). */
export function motivoDaRecusaDaCriacao(erro: unknown): MotivoDaRecusa {
  const codigo = erro instanceof ApiError ? erro.code : "";
  if (codigo === "required_fields_missing") return "recusa_da_regra";
  if (codigo === "not_found" || codigo === "stage_pipeline_mismatch") return "erro_ao_criar_lead";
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
  /** Todo o resto do formulário, como chegou. É PII. */
  fields?: Record<string, unknown>;
  utm?: Record<string, string>;
  remoteIp?: string | null;
  userAgent?: string | null;
  /** A página que hospedava o formulário (Origin ou Referer). */
  origin?: string | null;
  requestId?: string | null;
}

/** Teto por campo — um site pode mandar um textarea inteiro, e a tela é uma tabela. */
const MAX_TAMANHO_DE_VALOR = 2000;
const MAX_CAMPOS = 60;

/** Corta o que veio grande demais em vez de recusar a linha inteira. */
export function limitarCampos(entrada: Record<string, unknown>): Record<string, unknown> {
  const saida: Record<string, unknown> = {};
  let n = 0;
  for (const [chave, valor] of Object.entries(entrada)) {
    if (n >= MAX_CAMPOS) break;
    n += 1;
    saida[chave] = limitarValor(valor);
  }
  return saida;
}

/** O teto vale para QUALQUER valor, não só para string. */
function limitarValor(valor: unknown): unknown {
  if (typeof valor === "string") {
    return valor.length > MAX_TAMANHO_DE_VALOR
      ? `${valor.slice(0, MAX_TAMANHO_DE_VALOR)}…`
      : valor;
  }
  if (valor === null || valor === undefined || typeof valor !== "object") return valor;

  // `JSON.stringify` devolve `undefined` para valor não serializável e LANÇA em
  // referência circular.
  let serializado: string | undefined;
  try {
    serializado = JSON.stringify(valor);
  } catch {
    return "[non-serializable value]";
  }
  if (serializado === undefined) return "[non-serializable value]";
  return serializado.length > MAX_TAMANHO_DE_VALOR
    ? `${serializado.slice(0, MAX_TAMANHO_DE_VALOR)}…`
    : valor;
}

/** A página de onde o formulário veio. */
export function origemDaPagina(headers: Headers): string | null {
  const origin = headers.get("origin");
  if (origin && origin !== "null") return origin.slice(0, 500);
  const referer = headers.get("referer");
  if (!referer) return null;
  const semQuery = referer.split("?")[0] ?? referer;
  return semQuery.slice(0, 500);
}

export async function registrarCaptacao(
  admin: SupabaseClient,
  captacao: CaptacaoParaRegistrar,
): Promise<void> {
  const linha = {
    organization_id: captacao.organizationId,
    webhook_source_id: captacao.webhookSourceId,
    source_name: captacao.sourceName,
    lead_id: captacao.leadId ?? null,
    contact_id: captacao.contactId ?? null,
    outcome: captacao.outcome,
    reject_reason: captacao.rejectReason ?? null,
    captured_name: captacao.capturedName ?? null,
    captured_phone: captacao.capturedPhone ?? null,
    captured_email: captacao.capturedEmail ?? null,
    fields: limitarCampos(captacao.fields ?? {}),
    utm: captacao.utm ?? {},
    remote_ip: captacao.remoteIp ?? null,
    user_agent: captacao.userAgent?.slice(0, 500) ?? null,
    origin: captacao.origin ?? null,
    request_id: captacao.requestId ?? null,
  };
  const { error } = await admin.from("webhook_lead_captures").insert(linha);
  if (!error) return;

  // Falha ABERTA na ação (o lead entra de qualquer jeito) e ABERTA na
  // informação: a causa vai para o log nomeada.
  logger.error("[webhooks.captacao] não foi possível registrar o histórico da captação", {
    organizationId: captacao.organizationId,
    webhookSourceId: captacao.webhookSourceId,
    outcome: captacao.outcome,
    errorCode: error.code,
    errorMessage: error.message,
  });
}
