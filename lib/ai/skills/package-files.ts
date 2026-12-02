
import type { SupabaseClient } from '@supabase/supabase-js';

const SKILL_ASSETS_BUCKET = 'skill-assets';

interface ManifestEntry {
  path: string;
}


export function caminhosDoManifesto(manifest: readonly unknown[]): string[] {
  return manifest
    .filter(
      (m): m is ManifestEntry =>
        m !== null && typeof m === 'object' && typeof (m as ManifestEntry).path === 'string',
    )
    .map((m) => m.path);
}

export async function copiarArquivosDoPacote(
  deps: { admin: SupabaseClient },
  input: {
    organizationId: string;
    name: string;
    deVersionId: string;
    paraVersionId: string;
    manifest: readonly unknown[];
  },
): Promise<void> {
  const paths = caminhosDoManifesto(input.manifest);
  if (paths.length === 0) return;

  const bucket = deps.admin.storage.from(SKILL_ASSETS_BUCKET);
  const copiedValues: string[] = [];

  for (const path of paths) {
    const origin = `${input.organizationId}/${input.name}/${input.deVersionId}/${path}`;
    const destination = `${input.organizationId}/${input.name}/${input.paraVersionId}/${path}`;

    const { data, error } = await bucket.download(origin);
    if (error !== null || data === null) {
      await removeAlreadyCopied(bucket, copiedValues);
      throw new Error(`couldn't read the file '${path}' from the package's previous version (${origin})`);
    }


    const { error: uploadErr } = await bucket.upload(destination, Buffer.from(await data.arrayBuffer()), {
      upsert: false,
    });
    if (uploadErr !== null) {
      await removeAlreadyCopied(bucket, copiedValues);
      throw new Error(
        `couldn't copy the file '${path}' to the package's new version (${destination}): ${uploadErr.message}`,
      );
    }
    copiedValues.push(destination);
  }
}


async function removeAlreadyCopied(
  bucket: ReturnType<SupabaseClient['storage']['from']>,
  copiedValues: readonly string[],
): Promise<void> {
  if (copiedValues.length === 0) return;
  await bucket.remove([...copiedValues]).catch(() => undefined);
}
