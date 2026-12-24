
import { PHOTO_BUCKET, photoBelongsToProduct, photoMime } from '@/lib/catalog/photos';
import type { MediaTypeWithCaption } from '@/lib/messaging/media/media-with-legenda';
import { createAdminClient } from '@/lib/supabase/admin';

import type { Queryable } from '../queue/queue';
import { OK_KINDS, type BubbleOutcome } from './split-message';


export const CAPTION_LIMIT = 1024;

const BUCKET_FROM_CONVERSATION = 'whatsapp-media';


export const MEDIA_TEST_FOLDER = 'dry-run';

export interface PhotoToSend {

  kind?: 'image';

  storagePath: string;
  mime: string;

  type?: MediaTypeWithCaption;

  filename?: string;
}


export interface PreparedMedia {

  codigo: string;

  produtoResolvido: boolean;

  fotosCadastradas: number;

  fotosPreparadas: number;

  anexos: PhotoToSend[];

  falha?: { code: string; message: string };
}


export type CopyPhoto = (origin: string, destination: string) => Promise<boolean>;

interface Log {
  warn(msg: string, fields?: Record<string, unknown>): void;
}

export function copyPhotoInStorage(log: Log): CopyPhoto {
  return async (originLocal, destinationLocal) => {
    const { error } = await createAdminClient()
      .storage.from(PHOTO_BUCKET)
      .copy(originLocal, destinationLocal, { destinationBucket: BUCKET_FROM_CONVERSATION });
    if (!error) return true;

    if (/already exists/i.test(error.message) || (error as { statusCode?: string }).statusCode === '409') {
      return true;
    }
    log.warn('foto do catálogo não copiada para a conversa', { detalhe: error.message.slice(0, 120) });
    return false;
  };
}

export type PreparedPhotos =
  | { ok: true; fotos: PhotoToSend[]; tinha: number }
  | { ok: false; code: 'produto_nao_encontrado'; message: string };


export async function prepareProductPhotos(
  db: Queryable,
  copyLocal: CopyPhoto,
  input: { tenantId: string; conversationId: string; codigo: string },
): Promise<PreparedPhotos> {
  const { rows } = await db.query<{ id: string; photos: string[] | null }>(
    'select id, photos from catalog_products where organization_id = $1 and code = $2 and is_active',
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
  const thisValue = (product.photos ?? []).filter((c) =>
    photoBelongsToProduct(c, input.tenantId, product.id),
  );
  const photos: PhotoToSend[] = [];
  for (const originLocal2 of thisValue) {
    const destinationLocal2 = `${input.tenantId}/${input.conversationId}/catalogo-${originLocal2.split('/').pop()}`;
    if (await copyLocal(originLocal2, destinationLocal2))
      photos.push({ kind: 'image', storagePath: destinationLocal2, mime: photoMime(originLocal2) });
  }
  return { ok: true, fotos: photos, tinha: thisValue.length };
}


export async function sendWithPhotos<T extends BubbleOutcome>(
  body: string,
  photosLocal: readonly PhotoToSend[],
  opts: {
    enviarTexto: (body: string) => Promise<T>;
    enviarFoto: (photo: PhotoToSend, caption: string) => Promise<T>;
    sleep: (ms: number) => Promise<void>;
    jitter: () => number;
    restantes?: () => number;
  },
): Promise<T> {
  const fitsMoreOne = () => (opts.restantes?.() ?? Number.POSITIVE_INFINITY) > 0;
  const [cover, ...remaining] = photosLocal;
  if (!cover || !fitsMoreOne()) return opts.enviarTexto(body);
  const captionFits = body.length <= CAPTION_LIMIT;
  let last = captionFits ? await opts.enviarFoto(cover, body) : await opts.enviarTexto(body);
  for (const photoLocal of captionFits ? remaining : photosLocal) {
    if (!OK_KINDS.has(last.kind)) return last;
    if (!fitsMoreOne()) return last;
    await opts.sleep(opts.jitter());
    last = await opts.enviarFoto(photoLocal, '');
  }
  return last;
}
