/**
 * O token curto do clique — o pedaço que é IGUAL em toda captura, e por isso
 * mora um degrau acima de `google/` e de `meta/`.
 */
import { randomInt } from "node:crypto";
import type { SupabaseClient } from "@supabase/supabase-js";

import { logger } from "@/lib/logger";

// Sem 0/O/1/I/L: são os pares que mais se confundem ao reler — o token nunca é

const ALPHABET = "23456789ABCDEFGHJKMNPQRSTUVWXYZ";
const SIZE_OF_TOKEN = 6;
const ATTEMPTS_MAXIMUM = 5;


export type TabelaDeClickRefs = "google_ads_click_refs" | "meta_ads_click_refs";


export const PADRAO_DO_REF = /\[ref:([2-9A-HJ-NP-Z]{6})\]/;

/**
 * O mesmo `[ref:XXXXXX]` pode, em tese, existir nas duas tabelas da mesma
 * organização. Cada lado procura na PRÓPRIA tabela, e é isso:
 */

function generateToken(): string {
  let token = "";
  for (let i = 0; i < SIZE_OF_TOKEN; i++) {
    token += ALPHABET[randomInt(ALPHABET.length)];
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
  table: TabelaDeClickRefs,
  organizationId: string,
  fields: Record<string, unknown>,
): Promise<ClickRefCriado | null> {
  for (let attempt = 0; attempt < ATTEMPTS_MAXIMUM; attempt++) {
    const token = generateToken();
    const { error } = await admin.from(table).insert({
      organization_id: organizationId,
      token,
      ...fields,
    });
    if (!error) return { token };

    // de novo com outro token — é falha de rede/schema, não de sorte.
    if (error.code !== "23505") {
      logger.error("[plataformas-de-anuncio.captura-de-clique] insert falhou", {
        tabela: table,
        organizationId,
        codigo: error.code,
        detalhe: error.message,
      });
      return null;
    }
  }
  logger.error("[plataformas-de-anuncio.captura-de-clique] esgotou tentativas de token único", {
    tabela: table,
    organizationId,
  });
  return null;
}
