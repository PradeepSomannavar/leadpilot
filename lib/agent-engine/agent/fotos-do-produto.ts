
import { BUCKET_DAS_FOTOS, fotoPertenceAoProduto, mimeDaFoto } from '@/lib/catalogo/fotos';
import type { TipoDeMidiaComLegenda } from '@/lib/messaging/media/midia-com-legenda';
import { createAdminClient } from '@/lib/supabase/admin';

import type { Queryable } from '../queue/queue';
import { OK_KINDS, type BubbleOutcome } from './split-message';


export const LIMITE_DA_LEGENDA = 1024;

const BUCKET_FROM_CONVERSATION = 'whatsapp-media';


export const PASTA_DE_TESTE_DE_MIDIA = 'dry-run';

export interface FotoParaEnvio {

  kind?: 'image';

  storagePath: string;
  mime: string;

  type?: TipoDeMidiaComLegenda;

  filename?: string;
}


export interface MidiaPreparada {

  codigo: string;

  produtoResolvido: boolean;

  fotosCadastradas: number;

  fotosPreparadas: number;

  anexos: FotoParaEnvio[];

  falha?: { code: string; message: string };
}


export type CopiarFoto = (origin: string, destination: string) => Promise<boolean>;

interface Log {
  warn(msg: string, fields?: Record<string, unknown>): void;
}

export function copiarFotoNoStorage(log: Log): CopiarFoto {
  return async (originLocal, destinationLocal) => {
    const { error } = await createAdminClient()
      .storage.from(BUCKET_DAS_FOTOS)
      .copy(originLocal, destinationLocal, { destinationBucket: BUCKET_FROM_CONVERSATION });
    if (!error) return true;

    if (/already exists/i.test(error.message) || (error as { statusCode?: string }).statusCode === '409') {
      return true;
    }
    log.warn('foto do catálogo não copiada para a conversa', { detalhe: error.message.slice(0, 120) });
    return false;
  };
}

export type FotosPreparadas =
  | { ok: true; fotos: FotoParaEnvio[]; tinha: number }
  | { ok: false; code: 'produto_nao_encontrado'; message: string };


export async function prepararFotosDoProduto(
  db: Queryable,
  copyLocal: CopiarFoto,
  input: { tenantId: string; conversationId: string; codigo: string },
): Promise<FotosPreparadas> {
  const { rows } = await db.query<{ id: string; fotos: string[] | null }>(
    'select id, fotos from catalog_products where organization_id = $1 and codigo = $2 and ativo',
    [input.tenantId, input.codigo.trim()],
  );
  const product = rows[0];
  if (!product) {
    return {
      ok: false,
      code: 'produto_nao_encontrado',
      message:
        `there's no active product with code ${JSON.stringify(input.codigo)} in the catalog. Use the \`codigo\` that crm_search_products returned, or send without produto_codigo.`,
    };
  }
  // Só caminho que é DESTE produto: a linha é gravável pelo PostgREST e a cópia
  // é por service role — sem o filtro, sairia foto de outra organização.
  const thisValue = (product.fotos ?? []).filter((c) =>
    fotoPertenceAoProduto(c, input.tenantId, product.id),
  );
  const photos: FotoParaEnvio[] = [];
  for (const originLocal2 of thisValue) {
    const destinationLocal2 = `${input.tenantId}/${input.conversationId}/catalogo-${originLocal2.split('/').pop()}`;
    if (await copyLocal(originLocal2, destinationLocal2))
      photos.push({ kind: 'image', storagePath: destinationLocal2, mime: mimeDaFoto(originLocal2) });
  }
  return { ok: true, fotos: photos, tinha: thisValue.length };
}


export async function enviarComFotos<T extends BubbleOutcome>(
  body: string,
  photosLocal: readonly FotoParaEnvio[],
  opts: {
    enviarTexto: (body: string) => Promise<T>;
    enviarFoto: (photo: FotoParaEnvio, caption: string) => Promise<T>;
    sleep: (ms: number) => Promise<void>;
    jitter: () => number;
    restantes?: () => number;
  },
): Promise<T> {
  const fitsMoreOne = () => (opts.restantes?.() ?? Number.POSITIVE_INFINITY) > 0;
  const [cover, ...remaining] = photosLocal;
  if (!cover || !fitsMoreOne()) return opts.enviarTexto(body);
  const captionFits = body.length <= LIMITE_DA_LEGENDA;
  let last = captionFits ? await opts.enviarFoto(cover, body) : await opts.enviarTexto(body);
  for (const photoLocal of captionFits ? remaining : photosLocal) {
    if (!OK_KINDS.has(last.kind)) return last;
    if (!fitsMoreOne()) return last;
    await opts.sleep(opts.jitter());
    last = await opts.enviarFoto(photoLocal, '');
  }
  return last;
}
