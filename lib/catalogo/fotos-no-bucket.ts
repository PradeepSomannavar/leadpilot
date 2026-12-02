import "server-only";

import { BUCKET_DAS_FOTOS, fotoPertenceAoProduto } from "@/lib/catalogo/fotos";
import { logger } from "@/lib/logger";
import { createAdminClient } from "@/lib/supabase/admin";


export async function apagarDoBucket(
  orgId: string,
  id: string,
  paths: readonly string[],
  requestId: string,
): Promise<void> {
  const ofThis = paths.filter((c) => fotoPertenceAoProduto(c, orgId, id));
  if (ofThis.length === 0) return;
  const { error } = await createAdminClient().storage.from(BUCKET_DAS_FOTOS).remove(ofThis);
  if (error) {
    logger.warn("[produtos/fotos] remoção do arquivo falhou", { detalhe: error.message, requestId });
  }
}
