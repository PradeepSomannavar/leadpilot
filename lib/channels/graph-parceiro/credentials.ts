/** Canal Datafy — o interruptor da instalação e a credencial **por sessão**. */
import type { SupabaseClient } from "@supabase/supabase-js";

import { decryptWebhookSecret } from "@/lib/webhooks/secrets";
import { ARCHIVED_AT, queryTolerantToMissingArchived } from "../archived";

/** A instalação liga este canal? */
export function canalGraphParceiroLigado(
  valor: string | undefined = process.env.DATAFY_ENABLED,
): boolean {
  return (valor ?? "").trim().toLowerCase() === "true";
}

/** Como o canal se chama PARA O USUÁRIO — a tela não pode escrever a marca. */
export const GRAPH_PARTNER_LABEL = "Datafy";

export interface GraphPartnerCredentials {
  /** A conexão (`channel_sessions.id`) — escopo do espelho de modelos. */
  channelSessionId: string;
  phoneNumberId: string;
  /** A WABA (conta) do número — é o que endereça o catálogo de modelos. */
  wabaId: string;
  token: string;
}

/**
 * Raiz da API. `||` e `trim()` juntos: o `.env.example` entrega a chave VAZIA
 * prometendo "vazio usa a produção", e string vazia passaria pelo `??` …
 */
export function graphPartnerRootUrl(): string {
  return (process.env.DATAFY_API_BASE_URL?.trim() || "https://cloud.datafyapi.com.br").replace(
    /\/+$/,
    "",
  );
}

/** Base dos endpoints Graph-compatíveis: `{raiz}/v1`. */
export function graphPartnerGraphBase(): string {
  return `${graphPartnerRootUrl()}/v1`;
}

/** Credencial gravada na sessão DESTA ORGANIZAÇÃO que atende este número. */
export async function resolveGraphPartnerCreds(
  admin: SupabaseClient,
  lookup: { organizationId: string; phoneNumberId: string },
): Promise<GraphPartnerCredentials | null> {
  const { organizationId, phoneNumberId } = lookup;
  if (!organizationId || !phoneNumberId) return null;

  const base = () =>
    admin
      .from("channel_sessions")
      .select("id, datafy_phone_number_id, datafy_waba_id, datafy_token_encrypted")
      .eq("organization_id", organizationId)
      .eq("datafy_phone_number_id", phoneNumberId);
  const { data, error } = await queryTolerantToMissingArchived(
    () => base().is(ARCHIVED_AT, null).maybeSingle(),
    () => base().maybeSingle(),
  );
  if (error) {
    throw new Error(
      `graph_partner_creds_lookup_failed: ${error.code ?? "sem_codigo"} ${error.message ?? ""}`.trim(),
    );
  }

  const cifrado = (data as { datafy_token_encrypted?: unknown } | null)?.datafy_token_encrypted;
  if (!data || !cifrado) return null;

  const token = await decryptWebhookSecret(admin, cifrado as string);
  if (!token) return null;

  const linha = data as { id: string; datafy_phone_number_id: string; datafy_waba_id?: string | null };
  return {
    channelSessionId: linha.id,
    phoneNumberId: linha.datafy_phone_number_id,
    wabaId: linha.datafy_waba_id ?? "",
    token,
  };
}
