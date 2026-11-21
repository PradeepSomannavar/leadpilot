/** QUAL CHAVE O JEV USA — a regra, sobre linhas já lidas. */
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
  linhas: readonly T[],
  origem: OrigemDoJev = ORIGEM_PADRAO,
): T | null {
  const provedor = provedorDaCredencial(origem);
  const aptas = linhas.filter(
    (c) => c.provider === provedor && c.is_active && c.validated_at !== null,
  );
  return aptas.sort((a, b) => Date.parse(b.created_at) - Date.parse(a.created_at))[0] ?? null;
}
