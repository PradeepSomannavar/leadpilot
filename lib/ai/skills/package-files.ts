/** Herança dos arquivos do pacote quando o TEXTO da skill é salvo (#2047). */
import type { SupabaseClient } from '@supabase/supabase-js';

const SKILL_ASSETS_BUCKET = 'skill-assets';

interface EntradaDeManifesto {
  path: string;
}

/**
 * Paths de arquivo do manifesto. Só entradas com `path` string entram — o
 * filtro é o mesmo de `referenceEntries` (skill-references.ts), porque o …
 */
export function caminhosDoManifesto(manifest: readonly unknown[]): string[] {
  return manifest
    .filter(
      (m): m is EntradaDeManifesto =>
        m !== null && typeof m === 'object' && typeof (m as EntradaDeManifesto).path === 'string',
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
  const caminhos = caminhosDoManifesto(input.manifest);
  if (caminhos.length === 0) return;

  const bucket = deps.admin.storage.from(SKILL_ASSETS_BUCKET);
  const copiados: string[] = [];

  for (const caminho of caminhos) {
    const origem = `${input.organizationId}/${input.name}/${input.deVersionId}/${caminho}`;
    const destino = `${input.organizationId}/${input.name}/${input.paraVersionId}/${caminho}`;

    const { data, error } = await bucket.download(origem);
    if (error !== null || data === null) {
      await removerJaCopiados(bucket, copiados);
      throw new Error(`couldn't read the file '${caminho}' from the package's previous version (${origem})`);
    }
    // arrayBuffer, e não text(): asset é binário (png/pdf) e texto destruiria
    // o arquivo na ida e na volta.
    const { error: uploadErr } = await bucket.upload(destino, Buffer.from(await data.arrayBuffer()), {
      upsert: false,
    });
    if (uploadErr !== null) {
      await removerJaCopiados(bucket, copiados);
      throw new Error(
        `couldn't copy the file '${caminho}' to the package's new version (${destino}): ${uploadErr.message}`,
      );
    }
    copiados.push(destino);
  }
}

/**
 * Limpeza de melhor esforço: se ela falhar, o lixo fica no prefixo de uma
 * versão que NENHUM ponteiro aponta — nunca no caminho de quem joga.
 */
async function removerJaCopiados(
  bucket: ReturnType<SupabaseClient['storage']['from']>,
  copiados: readonly string[],
): Promise<void> {
  if (copiados.length === 0) return;
  await bucket.remove([...copiados]).catch(() => undefined);
}
