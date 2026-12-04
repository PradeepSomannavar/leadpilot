
import { sendMessageHandler } from "@/app/api/v1/messages/_handler";
import { ApiError } from "@/lib/api/types";
import type { EventHandler, EventRow, HandlerResult } from "@/lib/event-log/dispatcher";
import { logger } from "@/lib/logger";
import { emitirFalhaDeEntrega } from "@/lib/messaging/falha-de-entrega";
import { isMediaPathOwnedBy } from "@/lib/messaging/media/upload-validation";
import type { SendMessageInput } from "@/lib/schemas";
import { createAdminClient } from "@/lib/supabase/admin";
import type { SupabaseClient } from "@supabase/supabase-js";

import {
  EVENTO_REENVIO_DESACELERADO,
  MAX_REENVIOS,
  reenvioDesaceleradoAtende,
  TETO_DA_ESPERA_DA_FILA_MS,
} from "./reenvio-desacelerado";

export { MAX_REENVIOS, TETO_DA_ESPERA_DA_FILA_MS };

const CONSUMER_KEY = "messages.reenvio_desacelerado";
export const ESPERA_PADRAO_MS = 60_000;
export const ESPERA_MINIMA_MS = 30_000;
export const ESPERA_MAXIMA_MS = 5 * 60_000;

export const ESPERA_DA_FILA_MS = 15_000;

export const ESPERA_DO_TURNO_MS = 30_000;

const WINDOW_OF_QUEUE_MS = 30 * 60_000;

const TYPES_OF_MEDIA = new Set(["image", "audio", "video", "document"]);

interface RowOfMessage {
  id: string;
  conversation_id: string;
  contact_id: string | null;
  direction: string;
  status: string;
  type: string;
  body: string | null;
  media_storage_path: string | null;
  media_mime: string | null;
  media_size_bytes: number | null;
  reply_to_message_id: string | null;
  sent_via: string | null;
  sent_by_user_id: string | null;
  metadata: Record<string, unknown> | null;
  created_at: string;
  updated_at: string;
}

const COLUMNS =
  "id, conversation_id, contact_id, direction, status, type, body, media_storage_path, media_mime, media_size_bytes, reply_to_message_id, sent_via, sent_by_user_id, metadata, created_at, updated_at";

const result = (status: HandlerResult["status"], detail: string, retryAt?: number): HandlerResult => ({
  consumer_key: CONSUMER_KEY,
  status,
  detail,
  ...(retryAt !== undefined ? { retry_at: new Date(retryAt).toISOString() } : {}),
});


export function esperaDoPedido(waitMs: unknown): number {
  const requested = typeof waitMs === "number" && Number.isFinite(waitMs) && waitMs > 0 ? waitMs : ESPERA_PADRAO_MS;
  return Math.min(ESPERA_MAXIMA_MS, Math.max(ESPERA_MINIMA_MS, requested));
}


function bodyOfResend(organizationId: string, m: RowOfMessage): SendMessageInput | null {
  if (m.type === "text") {
    if (!m.body) return null;
    return {
      conversation_id: m.conversation_id,
      type: "text",
      body: m.body,
      ...(m.reply_to_message_id ? { reply_to_message_id: m.reply_to_message_id } : {}),
    } as SendMessageInput;
  }


  if (
    TYPES_OF_MEDIA.has(m.type) &&
    m.media_storage_path &&
    isMediaPathOwnedBy(m.media_storage_path, organizationId, m.conversation_id)
  ) {
    return {
      conversation_id: m.conversation_id,
      type: m.type,
      media_storage_path: m.media_storage_path,
      ...(m.media_mime ? { media_mime: m.media_mime } : {}),
      ...(m.media_size_bytes ? { media_size_bytes: m.media_size_bytes } : {}),
      ...(m.body ? { body: m.body } : {}),
      ...(m.reply_to_message_id ? { reply_to_message_id: m.reply_to_message_id } : {}),
    } as SendMessageInput;
  }
  return null;
}

function actorOfResend(m: RowOfMessage): Parameters<typeof sendMessageHandler>[1]["actor"] | null {
  if (!reenvioDesaceleradoAtende(m.sent_via)) return null;
  if (m.sent_via === "user") return m.sent_by_user_id ? { type: "user", id: m.sent_by_user_id } : null;
  if (m.sent_via === "ai") {

    // sai a assinatura "por agente", e a nova tentativa não pode trocar quem assina.
    const id = typeof m.metadata?.ai_actor_id === "string" ? m.metadata.ai_actor_id : "agent-engine";
    return { type: "ai_agent", id, role: "manager" };
  }
  return null;
}

async function shiftStillAndOwner(admin: SupabaseClient, organizationId: string, messageId: string): Promise<boolean> {
  const { data: book } = await admin
    .from("send_ledger")
    .select("job_id")
    .eq("organization_id", organizationId)
    .eq("crm_message_id", messageId)
    .limit(1)
    .maybeSingle();
  const jobId = (book as { job_id?: string } | null)?.job_id;
  if (!jobId) return false;
  const { data: job } = await admin
    .from("job_queue")
    .select("status")
    .eq("organization_id", organizationId)
    .eq("id", jobId)
    .maybeSingle();
  const status = (job as { status?: string } | null)?.status;
  return status === "pending" || status === "running";
}


async function agoOneInFront(
  admin: SupabaseClient,
  organizationId: string,
  m: RowOfMessage,
  reason: string,
): Promise<boolean> {
  const { data } = await admin
    .from("messages")
    .select("id, metadata")
    .eq("organization_id", organizationId)
    .eq("conversation_id", m.conversation_id)
    .eq("direction", "outbound")
    .eq("status", "queued")
    .neq("id", m.id)
    .lt("created_at", m.created_at)
    .gt("created_at", new Date(Date.parse(m.created_at) - WINDOW_OF_QUEUE_MS).toISOString())
    .limit(20);
  return ((data as { metadata?: Record<string, unknown> | null }[] | null) ?? []).some(
    (r) => r.metadata?.queued_reason === reason || typeof r.metadata?.reenvios_automaticos === "number",
  );
}


async function bookFailure(
  admin: SupabaseClient,
  organizationId: string,
  m: RowOfMessage,
  failure: { codigo: string; mensagem: string },
  lockedAt: string | null,
): Promise<void> {
  let q = admin
    .from("messages")
    .update({ status: "failed", error_code: failure.codigo, error_message: failure.mensagem })
    .eq("organization_id", organizationId)
    .eq("id", m.id)
    .eq("status", "queued");
  if (lockedAt) q = q.eq("updated_at", lockedAt);
  const { data } = await q.select("id");
  if (((data as unknown[] | null) ?? []).length === 0) return;
  await emitirFalhaDeEntrega(admin, {
    organizationId,
    source: "reenvio-desacelerado",
    falha: {
      message_id: m.id,
      conversation_id: m.conversation_id,
      contact_id: m.contact_id,
      contact: null,
      sent_via: m.sent_via,
      erro: { codigo: failure.codigo, titulo: failure.mensagem },
    },
  });
}

export async function tratarReenvioDesacelerado(
  row: EventRow,
  deps: { admin?: SupabaseClient; agora?: () => number; enviar?: typeof sendMessageHandler } = {},
): Promise<HandlerResult> {
  const now = deps.agora?.() ?? Date.now();
  const p = (row.payload ?? {}) as Record<string, unknown>;
  const messageId = typeof p.message_id === "string" ? p.message_id : null;
  const reason = typeof p.queued_reason === "string" ? p.queued_reason : null;
  if (!messageId || !reason) return result("skipped", "payload_incompleto");


  const createdAt = row.created_at ? Date.parse(row.created_at) : now;
  const when = createdAt + esperaDoPedido(p.espera_ms);
  if (now < when) return result("retry", "esperando_o_canal", when);

  const admin = deps.admin ?? createAdminClient();
  // ⚠️ Service role: a organização vem do EVENTO, nunca do payload.
  const org = row.organization_id;
  const { data, error } = await admin
    .from("messages")
    .select(COLUMNS)
    .eq("organization_id", org)
    .eq("id", messageId)
    .maybeSingle();
  if (error) return result("retry", `reading the message failed: ${error.message}`, now + ESPERA_PADRAO_MS);
  const m = data as RowOfMessage | null;
  if (!m) return result("skipped", "mensagem_inexistente");
  if (m.direction !== "outbound" || m.status !== "queued" || m.metadata?.queued_reason !== reason) {
    return result("skipped", "ja_nao_espera");
  }

  const actor = actorOfResend(m);
  if (!actor) return result("skipped", "tem_outro_dono");
  const body = bodyOfResend(org, m);
  if (!body) return result("skipped", "conteudo_nao_reenviavel");

  if (m.sent_via === "ai" && (await shiftStillAndOwner(admin, org, m.id))) {
    return result("retry", "turno_ainda_e_dono", now + ESPERA_DO_TURNO_MS);
  }
  if (now - createdAt < TETO_DA_ESPERA_DA_FILA_MS && (await agoOneInFront(admin, org, m, reason))) {
    return result("retry", "espera_a_da_frente", now + ESPERA_DA_FILA_MS);
  }

  const attempts = typeof m.metadata?.reenvios_automaticos === "number" ? m.metadata.reenvios_automaticos : 0;
  if (attempts >= MAX_REENVIOS) {
    await bookFailure(
      admin,
      org,
      m,
      {
        codigo: reason,
        mensagem: "The channel limited the sending pace and the message didn't go out on the new automatic attempts.",
      },
      null,
    );
    return result("ok", "desistiu");
  }



  const rest = Object.fromEntries(
    Object.entries(m.metadata ?? {}).filter(([k]) => k !== "queued_reason" && k !== "reenvios_automaticos"),
  );
  const { data: locked } = await admin
    .from("messages")
    .update({ metadata: { ...rest, reenvios_automaticos: attempts + 1 } })
    .eq("organization_id", org)
    .eq("id", m.id)
    .eq("status", "queued")
    .eq("updated_at", m.updated_at)
    .select("id, updated_at")
    .maybeSingle();
  if (!locked) return result("skipped", "outro_reenvio_em_curso");
  const lockedAt = (locked as { updated_at: string }).updated_at;

  const send = deps.enviar ?? sendMessageHandler;
  try {
    const sent = await send(
      admin,
      {
        organization_id: org,
        actor: actor,
        requestId: `reenvio-desacelerado:${m.id}:${attempts + 1}`,
        internalMessageId: m.id,
      },
      body,
    );
    // `queued` de novo: o canal desacelerou outra vez, e o envio já emitiu o

    return result("ok", `reenvio_${sent.status}`);
  } catch (err) {
    if (err instanceof ApiError) {
      // Recusa ANTES de tocar o canal (contato bloqueado, canal arquivado, janela

      await bookFailure(admin, org, m, { codigo: err.code, mensagem: err.message }, lockedAt);
      return result("ok", `recusado_${err.code}`);
    }


    await admin
      .from("messages")
      .update({ metadata: { ...rest, reenvios_automaticos: attempts + 1, queued_reason: reason } })
      .eq("organization_id", org)
      .eq("id", m.id)
      .eq("status", "queued")
      .eq("updated_at", lockedAt);
    logger.warn("[reenvio-desacelerado] a nova tentativa lançou", {
      organization_id: org,
      message_id: m.id,
      detail: err instanceof Error ? err.message.slice(0, 160) : String(err),
    });
    return result("retry", "falha_transitoria", now + ESPERA_PADRAO_MS);
  }
}

export const reenvioDesaceleradoHandler: EventHandler = {
  key: CONSUMER_KEY,
  // Reenviar é falar com o cliente: numa organização parada, não.
  naOrgParada: "pula",
  events: [EVENTO_REENVIO_DESACELERADO],
  handle: (row) => tratarReenvioDesacelerado(row),
};
