/** A CRIAÇÃO DO CARD NO OUTRO FUNIL — com os anexos (#4544). */
import type { SupabaseClient } from "@supabase/supabase-js";

import { createLeadHandler } from "@/app/api/v1/leads/_handler";
import type { HandlerCtx } from "@/lib/api/handlers/types";

import { copiarAnexosDoClone, copiarObjetoPeloAdmin, type CopiarObjetoDoStorage } from "./anexos-do-clone";
import { montaPayloadDoClone, type EtapaDoFunil, type OrigemParaClonar } from "./clonar-para-funil";

export interface CloneComAnexos {
  clone: Record<string, unknown>;
  anexos: { copiados: number; falhas: number };
}

export interface OpcoesDoClone {
  /**
   * Ajustes no payload do clone DEPOIS do `montaPayloadDoClone` — hoje só o
   * `lead.won`, que anula `retomado_de_lead_id` (a continuação do pós-venda não …
   */
  ajustes?: Record<string, unknown>;
  /** Injetado no teste; em produção a cópia é sempre pelo cliente de serviço. */
  copiarObjeto?: CopiarObjetoDoStorage;
}

export async function criarCloneNoFunil(
  db: SupabaseClient,
  ctx: HandlerCtx,
  origem: OrigemParaClonar,
  etapa: EtapaDoFunil,
  opcoes: OpcoesDoClone = {},
): Promise<CloneComAnexos> {
  const payload = { ...montaPayloadDoClone(origem, etapa), ...(opcoes.ajustes ?? {}) };
  const clone = await createLeadHandler(db, ctx, payload);
  const anexos = await copiarAnexosDoClone(
    db,
    {
      organizationId: ctx.organization_id,
      origemLeadId: origem.id,
      destinoLeadId: String(clone.id),
    },
    opcoes.copiarObjeto ?? copiarObjetoPeloAdmin(),
  );
  return { clone, anexos };
}
