
import { createAdminClient } from '@/lib/supabase/admin';

import { CONVERSATION_BUCKET, MATERIALS_BUCKET } from './materials';


export type CopyMaterial = (source: string, destination: string) => Promise<boolean>;

interface Log {
  warn(msg: string, fields?: Record<string, unknown>): void;
}

export function copyMaterialInStorage(log: Log): CopyMaterial {
  return async (source, destination) => {
    const { error } = await createAdminClient()
      .storage.from(MATERIALS_BUCKET)
      .copy(source, destination, { destinationBucket: CONVERSATION_BUCKET });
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
