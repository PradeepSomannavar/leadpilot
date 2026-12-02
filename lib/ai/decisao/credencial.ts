
import { ORIGEM_PADRAO, provedorDaCredencial, type OrigemDoJev } from "./origem";

import type { IDS_DE_PROVEDOR_DE_DECISAO } from "@/lib/ai/pontos/provedores";

export const PROVEDOR_DO_JEV = "typesafe" satisfies (typeof IDS_DE_PROVEDOR_DE_DECISAO)[number];

export interface LinhaDeCredencial {
  provider: string;
  is_active: boolean;
  validated_at: string | null;
  created_at: string;
}

/**
 * A credencial do provedor da ORIGEM do Jev, ativa e validada, mais recente.
 * Chave colada e ainda não conferida não conta: ela não sai para a rede.
 */
export function credencialEmUsoPeloJev<T extends LinhaDeCredencial>(
  rows: readonly T[],
  origin: OrigemDoJev = ORIGEM_PADRAO,
): T | null {
  const provider = provedorDaCredencial(origin);
  const eligible = rows.filter(
    (c) => c.provider === provider && c.is_active && c.validated_at !== null,
  );
  return eligible.sort((a, b) => Date.parse(b.created_at) - Date.parse(a.created_at))[0] ?? null;
}
