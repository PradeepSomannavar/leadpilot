/**
 * Apagar imagens da RESPOSTA RÁPIDA do bucket — o espelho de
 * `lib/catalogo/fotos-no-bucket.ts`.
 */
import { logger } from "@/lib/logger";
import { createAdminClient } from "@/lib/supabase/admin";
import { BUCKET_DAS_MIDIAS } from "@/lib/templates/midias";

export async function apagarMidiasDoTemplate(
  caminhos: readonly string[],
  requestId: string,
): Promise<void> {
  if (caminhos.length === 0) return;
  try {
    const { error } = await createAdminClient().storage.from(BUCKET_DAS_MIDIAS).remove([...caminhos]);
    if (!error) return;
  } catch {
    // A referência já foi gravada/apagada. Uma rejeição do transporte tem a
    // mesma semântica do erro estruturado: não desfaz a resposta bem-sucedida.
  }
  logger.error("[message-templates] falha ao apagar mídia do template", {
    requestId,
    quantidade: caminhos.length,
  });
}
