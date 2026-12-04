import "server-only";

import { PHOTO_BUCKET, photoBelongsToProduct } from "@/lib/catalogo/fotos";
import { logger } from "@/lib/logger";
import { createAdminClient } from "@/lib/supabase/admin";


export async function deleteFromBucket(
  orgId: string,
  id: string,
  paths: readonly string[],
  requestId: string,
): Promise<void> {
  const ofThis = paths.filter((c) => photoBelongsToProduct(c, orgId, id));
  if (ofThis.length === 0) return;
  const { error } = await createAdminClient().storage.from(PHOTO_BUCKET).remove(ofThis);
  if (error) {
    logger.warn("[produtos/fotos] remoção do arquivo falhou", { detalhe: error.message, requestId });
  }
}
