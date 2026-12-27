import { randomInt } from "node:crypto";
import type { SupabaseClient } from "@supabase/supabase-js";

import { logger } from "@/lib/logger";


const ALPHABET = "23456789ABCDEFGHJKMNPQRSTUVWXYZ";
const SIZE_OF_TOKEN = 6;
const ATTEMPTS_MAXIMUM = 5;


export type ClickRefTable = "google_ads_click_refs" | "meta_ads_click_refs";


export const REF_PATTERN = /\[ref:([2-9A-HJ-NP-Z]{6})\]/;


function generateToken(): string {
  let token = "";
  for (let i = 0; i < SIZE_OF_TOKEN; i++) {
    token += ALPHABET[randomInt(ALPHABET.length)];
  }
  return token;
}

export interface CreatedClickRef {
  token: string;
}

export async function createClickRef(
  admin: SupabaseClient,
  table: ClickRefTable,
  organizationId: string,
  fields: Record<string, unknown>,
): Promise<CreatedClickRef | null> {
  for (let attempt = 0; attempt < ATTEMPTS_MAXIMUM; attempt++) {
    const token = generateToken();
    const { error } = await admin.from(table).insert({
      organization_id: organizationId,
      token,
      ...fields,
    });
    if (!error) return { token };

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
