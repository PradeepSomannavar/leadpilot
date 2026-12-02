import { logger } from "@/lib/logger";
import { createAdminClient } from "@/lib/supabase/admin";
import { BUCKET_DAS_MIDIAS } from "@/lib/templates/midias";

export async function apagarMidiasDoTemplate(
  paths: readonly string[],
  requestId: string,
): Promise<void> {
  if (paths.length === 0) return;
  try {
    const { error } = await createAdminClient().storage.from(BUCKET_DAS_MIDIAS).remove([...paths]);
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
