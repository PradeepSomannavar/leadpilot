import "server-only";

import { audioBelongsToProduct, PRESENTATION_BUCKET } from "@/lib/catalogo/apresentacao";
import { logger } from "@/lib/logger";
import { createAdminClient } from "@/lib/supabase/admin";

export async function removeCatalogPresentationAudio(
  organizationId: string,
  productId: string,
  path: string | null | undefined,
  requestId: string,
): Promise<void> {
  if (!path || !audioBelongsToProduct(path, organizationId, productId)) return;
  const { error } = await createAdminClient()
    .storage.from(PRESENTATION_BUCKET)
    .remove([path]);
  if (error) {
    logger.warn("[products/ai-presentation/audio] remoção do arquivo falhou", {
      detail: error.message,
      requestId,
    });
  }
}
