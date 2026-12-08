import { logger } from "@/lib/logger";
import { createAdminClient } from "@/lib/supabase/admin";
import { MEDIA_BUCKET } from "@/lib/templates/midias";

export async function deleteTemplateMedia(
  paths: readonly string[],
  requestId: string,
): Promise<void> {
  if (paths.length === 0) return;
  try {
    const { error } = await createAdminClient().storage.from(MEDIA_BUCKET).remove([...paths]);
    if (!error) return;
  } catch {
    // A referência já foi gravada/apagada. Uma rejeição do transporte tem a
    // mesma semântica do erro estruturado: não desfaz a resposta bem-sucedida.
  }
  logger.error("[message-templates] falha ao apagar mídia do template", {
    requestId,
    quantidade: paths.length,
  });
}
