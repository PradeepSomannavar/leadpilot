
import { DEFAULT_SOURCE, credentialProvider, type JevSource } from "./origem";

import type { DECISION_PROVIDER_IDS } from "@/lib/ai/points/provedores";

export const JEV_PROVIDER = "typesafe" satisfies (typeof DECISION_PROVIDER_IDS)[number];

export interface CredentialRow {
  provider: string;
  is_active: boolean;
  validated_at: string | null;
  created_at: string;
}

/**
 * A credencial do provedor da ORIGEM do Jev, ativa e validada, mais recente.
 * Chave colada e ainda não conferida não conta: ela não sai para a rede.
 */
export function credentialInUseByJev<T extends CredentialRow>(
  rows: readonly T[],
  origin: JevSource = DEFAULT_SOURCE,
): T | null {
  const provider = credentialProvider(origin);
  const eligible = rows.filter(
    (c) => c.provider === provider && c.is_active && c.validated_at !== null,
  );
  return eligible.sort((a, b) => Date.parse(b.created_at) - Date.parse(a.created_at))[0] ?? null;
}
