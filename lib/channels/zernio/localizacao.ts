import type { SupabaseClient } from "@supabase/supabase-js";

import { logger } from "@/lib/logger";
import { enderecoAproximadoDoPino } from "@/lib/mapas/credencial";
import { lerLocalizacao, type Localizacao } from "@/lib/messaging/localizacao";

import type { ZernioCredentials } from "./credentials";
import type { ZernioInboundMessage } from "./webhook";

const MARKER = /^📍/u;

const RECENT = 20;
const TIME_LIMIT_MS = 4_000;
const ATTEMPTS = 2;
const WAIT_BETWEEN_ATTEMPTS_MS = 800;

export function ehMarcadorDeLocalizacao(textLocal: string | null): boolean {
  return textLocal !== null && MARKER.test(textLocal.trim());
}

type Raw = Record<string, unknown>;

function obj(v: unknown): Raw | null {
  return v && typeof v === "object" && !Array.isArray(v) ? (v as Raw) : null;
}

async function oneAttempt(
  creds: ZernioCredentials,
  conversationId: string,
  externalId: string,
): Promise<Localizacao | null | "nao_encontrada"> {
  const url =
    `${creds.baseUrl}/v1/inbox/conversations/${encodeURIComponent(conversationId)}/messages` +
    `?accountId=${encodeURIComponent(creds.accountId)}&limit=${RECENT}&sortOrder=desc`;
  const res = await fetch(url, {
    headers: { Authorization: `Bearer ${creds.apiKey}` },
    signal: AbortSignal.timeout(TIME_LIMIT_MS),
  });
  if (!res.ok) throw new Error(`zernio_${res.status}`);
  const json = obj(await res.json().catch(() => null));
  const list = Array.isArray(json?.messages) ? json.messages : [];
  const target = list
    .map(obj)
    .find((m) => m !== null && (m.id === externalId || m.platformMessageId === externalId));
  if (!target) return "nao_encontrada";
  return lerLocalizacao(obj(target.metadata)?.location);
}

export async function buscarLocalizacaoZernio(
  creds: ZernioCredentials,
  conversationId: string,
  externalId: string,
  wait: (ms: number) => Promise<void> = (ms) => new Promise((r) => setTimeout(r, ms)),
): Promise<Localizacao | null> {
  for (let i = 1; i <= ATTEMPTS; i++) {
    const r = await oneAttempt(creds, conversationId, externalId);
    if (r !== "nao_encontrada") return r;
    if (i < ATTEMPTS) await wait(WAIT_BETWEEN_ATTEMPTS_MS);
  }
  return null;
}

export async function completarLocalizacao(
  admin: SupabaseClient,
  organizationId: string,
  msg: ZernioInboundMessage,
): Promise<ZernioInboundMessage> {
  if (msg.kind !== "message" || msg.attachments.length > 0) return msg;
  const location = msg.location;
  if (!location || location.aproximado) return msg;
  try {
    const approximate = await enderecoAproximadoDoPino(admin, organizationId, location);
    return approximate ? { ...msg, location: { ...location, aproximado: approximate } } : msg;
  } catch (err) {
    logger.warn("zernio: endereço aproximado do pino falhou — o pino entra só com as coordenadas", {
      organization_id: organizationId,
      detail: err instanceof Error ? err.message : String(err),
    });
    return msg;
  }
}

export function pinoFicouSemCoordenadas(msg: ZernioInboundMessage): boolean {
  return (
    msg.kind === "message" &&
    msg.direction === "inbound" &&
    msg.attachments.length === 0 &&
    !msg.location &&
    Boolean(msg.accountId) &&
    ehMarcadorDeLocalizacao(msg.text)
  );
}

export const EVENTO_NOVA_BUSCA_DO_PINO = "message.location_retry_requested";

export async function pedirNovaBuscaDoPino(
  admin: SupabaseClient,
  organizationId: string,
  messageId: string,
  msg: ZernioInboundMessage,
): Promise<void> {
  const { error } = await admin.rpc(
    "emit_event" as never,
    {
      p_event_type: EVENTO_NOVA_BUSCA_DO_PINO,
      p_entity_kind: "message",
      p_entity_id: messageId,
      p_payload: {
        message_id: messageId,
        account_id: msg.accountId,
        provider_conversation_id: msg.conversationId,
        external_id: msg.externalId,
      },
      p_metadata: { source: "zernio_webhook" },
      p_organization_id: organizationId,
    } as never,
  );
  if (error) {
    logger.warn("zernio: não consegui pedir a nova busca do pino", { organization_id: organizationId, detail: error.message });
  }
}
