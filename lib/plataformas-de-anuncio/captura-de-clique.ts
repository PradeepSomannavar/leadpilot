/**
 * O token curto do clique — o pedaço que é IGUAL em toda captura, e por isso
 * mora um degrau acima de `google/` e de `meta/`.
 */
import { randomInt } from "node:crypto";
import type { SupabaseClient } from "@supabase/supabase-js";

import { logger } from "@/lib/logger";

// Sem 0/O/1/I/L: são os pares que mais se confundem ao reler — o token nunca é
// DIGITADO por um humano (vai pronto no link), mas é lido por humano quando …
const ALFABETO = "23456789ABCDEFGHJKMNPQRSTUVWXYZ";
const TAMANHO_DO_TOKEN = 6;
const TENTATIVAS_MAXIMAS = 5;

/**
 * As tabelas de vestíbulo do clique. Lista fechada porque o nome da tabela
 * chega aqui como texto:
 */
export type TabelaDeClickRefs = "google_ads_click_refs" | "meta_ads_click_refs";

/**
 * `[ref:XXXXXX]` — colchetes e prefixo de propósito, para não casar por
 * acidente com seis caracteres que apareçam à toa no meio de uma mensagem …
 */
export const PADRAO_DO_REF = /\[ref:([2-9A-HJ-NP-Z]{6})\]/;

/**
 * O mesmo `[ref:XXXXXX]` pode, em tese, existir nas duas tabelas da mesma
 * organização. Cada lado procura na PRÓPRIA tabela, e é isso:
 */

function gerarToken(): string {
  let token = "";
  for (let i = 0; i < TAMANHO_DO_TOKEN; i++) {
    token += ALFABETO[randomInt(ALFABETO.length)];
  }
  return token;
}

export interface ClickRefCriado {
  token: string;
}

/**
 * Grava uma linha de clique com token único. Colisão é praticamente impossível
 * (32^6 ≈ 1 bilhão de combinações por organização), mas as tabelas têm índice …
 */
export async function criarClickRef(
  admin: SupabaseClient,
  tabela: TabelaDeClickRefs,
  organizationId: string,
  campos: Record<string, unknown>,
): Promise<ClickRefCriado | null> {
  for (let tentativa = 0; tentativa < TENTATIVAS_MAXIMAS; tentativa++) {
    const token = gerarToken();
    const { error } = await admin.from(tabela).insert({
      organization_id: organizationId,
      token,
      ...campos,
    });
    if (!error) return { token };
    // 23505 = unique_violation. Qualquer outro código não se resolve tentando
    // de novo com outro token — é falha de rede/schema, não de sorte.
    if (error.code !== "23505") {
      logger.error("[plataformas-de-anuncio.captura-de-clique] insert falhou", {
        tabela,
        organizationId,
        codigo: error.code,
        detalhe: error.message,
      });
      return null;
    }
  }
  logger.error("[plataformas-de-anuncio.captura-de-clique] esgotou tentativas de token único", {
    tabela,
    organizationId,
  });
  return null;
}
