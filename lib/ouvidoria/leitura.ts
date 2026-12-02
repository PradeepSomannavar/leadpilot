
import type { SupabaseClient } from "@supabase/supabase-js";
import { z } from "zod";

import { logger } from "@/lib/logger";

import type { CanalDaOuvidoria, StatusDaOuvidoria } from "./registro";

export interface ManifestacaoLida {
  id: string;
  protocolo: string;
  canal: CanalDaOuvidoria;
  texto: string;
  contactId: string | null;
  status: StatusDaOuvidoria;
  createdAt: string;
  updatedAt: string;
}

export type ResultadoDaLeitura =
  | { ok: true; manifestacao: ManifestacaoLida }
  | { ok: false; erro: "nao_encontrada" | "erro_ao_ler" };

export interface DepsDaLeitura {
  supabase: SupabaseClient;
  /** A organização ATIVA da sessão — nunca id de argumento. */
  organizationId: string;
}

const COLUMNS = "id, protocolo, canal, texto, contact_id, status, created_at, updated_at";

function object(v: unknown): Record<string, unknown> | null {
  return v && typeof v === "object" && !Array.isArray(v) ? (v as Record<string, unknown>) : null;
}

/** Uma manifestação da organização, ou `nao_encontrada`. Nunca lança. */
export async function lerManifestacao(
  deps: DepsDaLeitura,
  id: unknown,
): Promise<ResultadoDaLeitura> {
  const read = z.uuid().safeParse(id);

  if (!read.success) return { ok: false, erro: "nao_encontrada" };

  const { data, error } = await deps.supabase
    .from("ouvidoria_manifestacoes")
    .select(COLUMNS)
    .eq("organization_id", deps.organizationId)
    .eq("id", read.data)
    .maybeSingle();

  if (error) {
    logger.warn("[ouvidoria] leitura da manifestação falhou", {
      organization_id: deps.organizationId,
      error: error.message,
    });
    return { ok: false, erro: "erro_ao_ler" };
  }

  const row = object(data);
  if (!row) return { ok: false, erro: "nao_encontrada" };

  return {
    ok: true,
    manifestacao: {
      id: String(row.id),
      protocolo: String(row.protocolo),
      canal: row.canal as CanalDaOuvidoria,
      texto: String(row.texto),
      contactId: row.contact_id === null || row.contact_id === undefined ? null : String(row.contact_id),
      status: row.status as StatusDaOuvidoria,
      createdAt: String(row.created_at),
      updatedAt: String(row.updated_at),
    },
  };
}
