import { transportaMensagem } from "./capabilities";
import { canalDesativado } from "./desativado";
import { lerEstadoDoCanal } from "./estado";
import { ehNomeDeSessaoE2E } from "./sessoes-e2e";

export interface CanalObservado {
  id: string;
  provider?: string | null;
  status?: string | null;
  waha_session_name?: string | null;
  metadata?: Record<string, unknown> | null;
  phone_number?: string | null;
  archived_at?: string | null;
}

export function candidatosParaConversaNova<T extends CanalObservado>(
  channels: readonly T[] | undefined | null,
): T[] {
  if (!Array.isArray(channels)) return [];
  return channels.filter(
    (c) =>
      transportaMensagem(c.provider) &&
      !!c.phone_number &&
      !c.archived_at &&
      !canalDesativado(c.metadata ?? null) &&
      !ehNomeDeSessaoE2E(c.waha_session_name ?? null),
  );
}

export function elegiveisParaConversaNova<T extends CanalObservado>(
  candidates: readonly T[],
): T[] {
  return candidates.filter((c) => lerEstadoDoCanal(c.status).utilizavel);
}

const LABEL_OF_TYPE: Record<string, string> = {
  waha: "WAHA (QR Code)",
  meta_cloud: "Meta Cloud API",
  zernio: "Zernio",
  datafy: "Datafy",
};

export function rotuloDoTipoDeCanal(provider: string | null | undefined): string | null {
  if (!provider) return null;
  return LABEL_OF_TYPE[provider] ?? null;
}
