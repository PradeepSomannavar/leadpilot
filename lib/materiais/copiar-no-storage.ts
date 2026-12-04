
import { createAdminClient } from '@/lib/supabase/admin';

import { BUCKET_DA_CONVERSA, BUCKET_DOS_MATERIAIS } from './materiais';


export type CopiarMaterial = (source: string, destination: string) => Promise<boolean>;

interface Log {
  warn(msg: string, fields?: Record<string, unknown>): void;
}

export function copiarMaterialNoStorage(log: Log): CopiarMaterial {
  return async (source, destination) => {
    const { error } = await createAdminClient()
      .storage.from(BUCKET_DOS_MATERIAIS)
      .copy(source, destination, { destinationBucket: BUCKET_DA_CONVERSA });
    if (!error) return true;

    if (/already exists/i.test(error.message) || (error as { statusCode?: string }).statusCode === '409') {
      return true;
    }
    log.warn('material da empresa não copiado para a conversa', {
      detalhe: error.message.slice(0, 120),
    });
    return false;
  };
}
