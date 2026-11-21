/** Os canais que o seletor da CONVERSA NOVA pode oferecer (issue #2382). */
import { transportaMensagem } from "./capabilities";
import { canalDesativado } from "./desativado";
import { lerEstadoDoCanal } from "./estado";
import { ehNomeDeSessaoE2E } from "./sessoes-e2e";

/** O recorte mínimo que estas funções leem de `channel_sessions`. */
export interface CanalObservado {
  id: string;
  provider?: string | null;
  status?: string | null;
  waha_session_name?: string | null;
  metadata?: Record<string, unknown> | null;
  phone_number?: string | null;
  /** Coluna só existe após a migration 0106; ausente = não arquivado. */
  archived_at?: string | null;
}

/** Quem APARECE no seletor da conversa nova. Lista vazia é resposta válida. */
export function candidatosParaConversaNova<T extends CanalObservado>(
  canais: readonly T[] | undefined | null,
): T[] {
  if (!Array.isArray(canais)) return [];
  return canais.filter(
    (c) =>
      transportaMensagem(c.provider) &&
      !!c.phone_number &&
      !c.archived_at &&
      !canalDesativado(c.metadata ?? null) &&
      !ehNomeDeSessaoE2E(c.waha_session_name ?? null),
  );
}

/** Quem, entre os candidatos, pode SER ESCOLHIDO (estado utilizável). */
export function elegiveisParaConversaNova<T extends CanalObservado>(
  candidatos: readonly T[],
): T[] {
  return candidatos.filter((c) => lerEstadoDoCanal(c.status).utilizavel);
}

/**
 * Como o TIPO do canal se chama na tela — o "tipo/provedor" que a issue #2382
 * pede no seletor (Meta Cloud API, WAHA/QR Code, etc.).
 */
const ROTULO_DO_TIPO: Record<string, string> = {
  waha: "WAHA (QR Code)",
  meta_cloud: "Meta Cloud API",
  zernio: "Zernio",
  datafy: "Datafy",
};

export function rotuloDoTipoDeCanal(provider: string | null | undefined): string | null {
  if (!provider) return null;
  return ROTULO_DO_TIPO[provider] ?? null;
}
