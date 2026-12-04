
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

  ajustes?: Record<string, unknown>;

  copiarObjeto?: CopiarObjetoDoStorage;
}

export async function criarCloneNoFunil(
  db: SupabaseClient,
  ctx: HandlerCtx,
  source: OrigemParaClonar,
  stage: EtapaDoFunil,
  options: OpcoesDoClone = {},
): Promise<CloneComAnexos> {
  const payload = { ...montaPayloadDoClone(source, stage), ...(options.ajustes ?? {}) };
  const clone = await createLeadHandler(db, ctx, payload);
  const attachments = await copiarAnexosDoClone(
    db,
    {
      organizationId: ctx.organization_id,
      origemLeadId: source.id,
      destinoLeadId: String(clone.id),
    },
    options.copiarObjeto ?? copiarObjetoPeloAdmin(),
  );
  return { clone, anexos: attachments };
}
