import type { SupabaseClient } from "@supabase/supabase-js";

import { logger } from "@/lib/logger";

import { CHANNEL_PROVIDER_ZERNIO } from "./capabilities";
import {
  contaDoEventoZernio,
  verifyInboundWebhookSignature,
  type InboundWebhookInput,
} from "./inbound";
import { samePhone } from "./phone-variants";
import { segredoDoWebhookDaInstalacao } from "./zernio/webhook-da-instalacao";

export type SessaoDaEntrada = InboundWebhookInput["session"] & { archived_at?: string | null };

export type EntradaDaInstalacao =
  | { tipo: "sessao"; sessao: SessaoDaEntrada; secret: string }
  | { tipo: "recusa"; status: 401 | 404; motivo: string }
  | { tipo: "ignorar"; motivo: string };

const COLUMNS = "id, organization_id, provider, display_name, phone_number, archived_at";

function numberOfEvent(rawBody: string): string | null {
  try {
    const p = JSON.parse(rawBody) as { event?: unknown; number?: { phoneNumber?: unknown } };
    if (typeof p.event !== "string" || !p.event.startsWith("whatsapp.number.")) return null;
    return typeof p.number?.phoneNumber === "string" && p.number.phoneNumber
      ? p.number.phoneNumber
      : null;
  } catch {
    return null;
  }
}

export async function resolverEntradaDaInstalacao(
  admin: SupabaseClient,
  rawBody: string,
  headers: Headers,
): Promise<EntradaDaInstalacao> {
  const secret = await segredoDoWebhookDaInstalacao();
  if (!secret) return { tipo: "recusa", status: 404, motivo: "sem_webhook_da_instalacao" };
  if (!verifyInboundWebhookSignature(CHANNEL_PROVIDER_ZERNIO, rawBody, headers, secret)) {
    return { tipo: "recusa", status: 401, motivo: "bad_signature" };
  }

  const ofInstallation = () =>
    admin
      .from("channel_sessions")
      .select(COLUMNS)
      .eq("provider", CHANNEL_PROVIDER_ZERNIO)
      .eq("zernio_credencial_da_instalacao", true)
      .is("archived_at", null);

  const account = contaDoEventoZernio(rawBody);
  if (account) {
    const { data, error } = await ofInstallation().eq("zernio_account_id", account).limit(2);
    if (error) throw new Error(`account session not read: ${error.message}`);
    const sessions = (data ?? []) as SessaoDaEntrada[];
    if (sessions.length > 1) {
      logger.warn("[entrada-da-instalacao] conta em mais de uma sessão ativa; evento descartado", {
        sessoes: sessions.map((s) => s.id),
      });
      return { tipo: "ignorar", motivo: "conta_em_mais_de_uma_sessao" };
    }
    const [session] = sessions;
    return session
      ? { tipo: "sessao", sessao: session, secret }
      : { tipo: "ignorar", motivo: "conta_desconhecida" };
  }

  const numberLocal = numberOfEvent(rawBody);
  if (numberLocal) {
    const { data, error } = await ofInstallation();
    if (error) throw new Error(`installation sessions not read: ${error.message}`);
    const ofNumber = ((data ?? []) as SessaoDaEntrada[]).filter(
      (s) => !!s.phone_number && samePhone(s.phone_number, numberLocal),
    );
    const [sessionLocal] = ofNumber;
    return ofNumber.length === 1 && sessionLocal
      ? { tipo: "sessao", sessao: sessionLocal, secret }
      : { tipo: "ignorar", motivo: "numero_desconhecido" };
  }

  return { tipo: "ignorar", motivo: "evento_sem_conta" };
}
