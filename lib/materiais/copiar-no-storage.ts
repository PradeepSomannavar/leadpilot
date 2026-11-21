/** A CÓPIA do material para a pasta da conversa (#4129). */
import { createAdminClient } from '@/lib/supabase/admin';

import { BUCKET_DA_CONVERSA, BUCKET_DOS_MATERIAIS } from './materiais';

/** Copia do bucket da empresa para a conversa. `true` = o arquivo está no destino. */
export type CopiarMaterial = (origem: string, destino: string) => Promise<boolean>;

interface Log {
  warn(msg: string, fields?: Record<string, unknown>): void;
}

export function copiarMaterialNoStorage(log: Log): CopiarMaterial {
  return async (origem, destino) => {
    const { error } = await createAdminClient()
      .storage.from(BUCKET_DOS_MATERIAIS)
      .copy(origem, destino, { destinationBucket: BUCKET_DA_CONVERSA });
    if (!error) return true;
    // Já copiado antes para esta conversa: o arquivo que precisamos está lá.
    if (/already exists/i.test(error.message) || (error as { statusCode?: string }).statusCode === '409') {
      return true;
    }
    log.warn('material da empresa não copiado para a conversa', {
      detalhe: error.message.slice(0, 120),
    });
    return false;
  };
}
