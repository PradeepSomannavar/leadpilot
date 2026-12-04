/**
 * Baixa a imagem de `imagem_url` com a rede do CRM e confere o que chegou (Spec 25 R4).
 * Quem guarda e manda ao canal é o turno: o gateway nunca vê a URL da fonte.
 */
import { createHash } from 'node:crypto';
import { lookup as dnsLookup } from 'node:dns/promises';
import { request as httpsRequest } from 'node:https';
import { isIPv4, isIPv6 } from 'node:net';

import { assertSafeOutboundUrl } from '@/lib/automation/outbound-url';
import { ipEhEspecial } from '@/lib/automation/outbound-ip';
import { isMediaPathOwnedBy } from '@/lib/messaging/media/upload-validation';

import { formatoDeImagemPorUrl } from './imagem-por-url';

export const TETO_DE_BYTES_DA_IMAGEM = 5 * 1024 * 1024;
export const TIMEOUT_DO_DOWNLOAD_MS = 8000;

export type MimeDeImagem = 'image/jpeg' | 'image/png' | 'image/webp';

export type ResultadoDownload =
  | { ok: true; bytes: Buffer; mime: MimeDeImagem }
  | { ok: false; motivo: string };

/** Resposta crua da rede. `corpo` entrega pedaços; quem para de ler chama `descartar`. */
export interface RespostaDeRede {
  status: number;
  contentType: string | undefined;
  corpo: AsyncIterable<Buffer>;
  descartar: () => void;
}

export interface DepsDeDownload {
  resolver: (host: string) => Promise<Array<{ address: string; family: number }>>;
  requisitar: (args: {
    url: URL;
    ip: string;
    family: number;
    timeoutMs: number;
  }) => Promise<RespostaDeRede>;
}

/** Resolver real: `lookup` do DNS com todos os endereços. */
async function resolveOfReal(host: string): Promise<Array<{ address: string; family: number }>> {
  const addresses = await dnsLookup(host, { all: true });
  return addresses.map((e) => ({ address: e.address, family: e.family }));
}

/** Requisição real. Conecta ao `ip` já validado através da opção `lookup`: */
function requestOfReal(args: {
  url: URL;
  ip: string;
  family: number;
  timeoutMs: number;
}): Promise<RespostaDeRede> {
  return new Promise((resolve, reject) => {
    const req = httpsRequest(
      args.url,
      {
        method: 'GET',
        headers: { accept: 'image/jpeg,image/png,image/webp' },
        // Conexão própria, fora do pool global: o socket aberto para este IP não serve a outra requisição.
        agent: false,
        lookup: (
          _host: string,
          options: unknown,
          cb: (errorLocal: Error | null, addressLocal: string | Array<{ address: string; family: number }>, familyLocal?: number) => void,
        ) => {
          const allLocal =
            typeof options === 'object' && options !== null && (options as { all?: boolean }).all === true;
          if (allLocal) cb(null, [{ address: args.ip, family: args.family }]);
          else cb(null, args.ip, args.family);
        },
      },
      (res) => {
        resolve({
          status: res.statusCode ?? 0,
          contentType: res.headers['content-type'],
          corpo: res,
          descartar: () => {
            res.resume();
            req.destroy();
          },
        });
        res.on('close', () => {
          clearTimeout(deadline);
        });
      },
    );
    const deadline = setTimeout(() => req.destroy(new Error('timeout_do_download')), args.timeoutMs);
    req.on('error', (errorLocal2) => {
      clearTimeout(deadline);
      reject(errorLocal2);
    });
    req.end();
  });
}

const DEPS_REAL: DepsDeDownload = { resolver: resolveOfReal, requisitar: requestOfReal };

/**
 * Escolhe o IP de conexão. Literal de IPv4 é julgado direto; nome é resolvido UMA
 * vez, e se QUALQUER endereço cair em faixa especial a conexão nem é tentada.
 */
export async function escolherIpSeguro(
  host: string,
  resolveLocal: DepsDeDownload['resolver'],
): Promise<{ ok: true; ip: string; family: number } | { ok: false; motivo: string }> {
  if (isIPv4(host)) {
    if (ipEhEspecial(host)) return { ok: false, motivo: 'destino_interno' };
    return { ok: true, ip: host, family: 4 };
  }
  if (isIPv6(host)) return { ok: false, motivo: 'destino_interno' };
  let addressesLocal: Array<{ address: string; family: number }>;
  try {
    addressesLocal = await resolveLocal(host);
  } catch {
    return { ok: false, motivo: 'dns_falhou' };
  }
  if (addressesLocal.length === 0) return { ok: false, motivo: 'dns_falhou' };
  if (addressesLocal.some((e) => ipEhEspecial(e.address))) return { ok: false, motivo: 'destino_interno' };
  const selected = addressesLocal[0]!;
  return { ok: true, ip: selected.address, family: selected.family };
}

/**
 * Lê o corpo em pedaços e para ao passar do teto. `descartar` solta a conexão; o
 * que não foi lido não é lido.
 */
export async function lerComTeto(
  body: AsyncIterable<Buffer>,
  cap: number,
  discard: () => void,
): Promise<{ ok: true; bytes: Buffer } | { ok: false; motivo: string }> {
  const chunks: Buffer[] = [];
  let total = 0;
  for await (const chunk of body) {
    total += chunk.length;
    if (total > cap) {
      discard();
      return { ok: false, motivo: 'imagem_grande_demais' };
    }
    chunks.push(chunk);
  }
  return { ok: true, bytes: Buffer.concat(chunks) };
}

/** Bytes mágicos: o conteúdo precisa ser do MIME declarado pela extensão. */
export function bateComOTipo(bytes: Buffer, mime: MimeDeImagem): boolean {
  switch (mime) {
    case 'image/jpeg':
      return bytes.length >= 3 && bytes[0] === 0xff && bytes[1] === 0xd8 && bytes[2] === 0xff;
    case 'image/png':
      return bytes.length >= 4 && bytes.subarray(0, 4).equals(Buffer.from([0x89, 0x50, 0x4e, 0x47]));
    case 'image/webp':
      return (
        bytes.length >= 12 &&
        bytes.subarray(0, 4).toString('ascii') === 'RIFF' &&
        bytes.subarray(8, 12).toString('ascii') === 'WEBP'
      );
    default:
      return false;
  }
}

export async function baixarImagemSegura(
  raw: string,
  deps: DepsDeDownload = DEPS_REAL,
): Promise<ResultadoDownload> {
  const form = formatoDeImagemPorUrl(raw);
  if (!form.ok) return { ok: false, motivo: form.motivo };

  let url: URL;
  try {
    assertSafeOutboundUrl(raw);
    url = new URL(raw);
  } catch (errorLocal3) {
    return { ok: false, motivo: errorLocal3 instanceof Error ? errorLocal3.message : 'unsafe_url' };
  }

  const destination = await escolherIpSeguro(url.hostname, deps.resolver);
  if (!destination.ok) return destination;

  let reply: RespostaDeRede;
  try {
    reply = await deps.requisitar({
      url,
      ip: destination.ip,
      family: destination.family,
      timeoutMs: TIMEOUT_DO_DOWNLOAD_MS,
    });
  } catch {
    return { ok: false, motivo: 'download_falhou' };
  }

  if (reply.status >= 300 && reply.status < 400) {
    reply.descartar();
    return { ok: false, motivo: 'redirect_recusado' };
  }
  if (reply.status !== 200) {
    reply.descartar();
    return { ok: false, motivo: 'status_nao_200' };
  }

  // O tipo declarado (sem parâmetros) tem de ser o da extensão: jpg→jpeg, png, webp.
  const type = (reply.contentType ?? '').split(';')[0]!.trim().toLowerCase();
  if (type !== form.mime) {
    reply.descartar();
    return { ok: false, motivo: 'conteudo_nao_e_imagem' };
  }

  let read: Awaited<ReturnType<typeof lerComTeto>>;
  try {
    read = await lerComTeto(reply.corpo, TETO_DE_BYTES_DA_IMAGEM, reply.descartar);
  } catch {
    reply.descartar();
    return { ok: false, motivo: 'download_falhou' };
  }
  if (!read.ok) return read;

  if (!bateComOTipo(read.bytes, form.mime as MimeDeImagem)) {
    return { ok: false, motivo: 'conteudo_nao_e_imagem' };
  }
  return { ok: true, bytes: read.bytes, mime: form.mime as MimeDeImagem };
}

/** O que `guardarImagemNaConversa` precisa do Storage: só o upload do bucket da conversa. */
export interface StorageDaConversa {
  storage: {
    from(bucket: string): {
      upload(
        path: string,
        bodyLocal: Buffer,
        optionsLocal: { contentType: string; upsert: boolean },
      ): Promise<{ error: { message: string; statusCode?: string } | null }>;
    };
  };
}

const BUCKET_FROM_CONVERSATION = 'whatsapp-media';
const EXTENSION_OF_MIME: Record<MimeDeImagem, string> = {
  'image/jpeg': 'jpg',
  'image/png': 'png',
  'image/webp': 'webp',
};

/**
 * Grava a imagem baixada na pasta da conversa. O nome sai do CONTEÚDO (hash), então
 * repetir a mesma imagem na mesma conversa reaproveita o arquivo:
 */
export async function guardarImagemNaConversa(
  admin: StorageDaConversa,
  input: { tenantId: string; conversationId: string; bytes: Buffer; mime: MimeDeImagem },
): Promise<{ ok: true; storagePath: string; mime: MimeDeImagem } | { ok: false; motivo: string }> {
  // Os dois ids vêm do turno, mas o caminho é montado por texto: um id com barra ou `..`
  // faria o arquivo cair em outra pasta, e a posse abaixo só confere o que vem DEPOIS do prefixo.
  const segmentSimple = (s: string) => s !== '' && s !== '.' && s !== '..' && !/[\\/]/.test(s);
  if (!segmentSimple(input.tenantId) || !segmentSimple(input.conversationId)) {
    return { ok: false, motivo: 'caminho_invalido' };
  }
  const hash = createHash('sha256').update(input.bytes).digest('hex').slice(0, 16);
  const storagePath = `${input.tenantId}/${input.conversationId}/externa-${hash}.${EXTENSION_OF_MIME[input.mime]}`;
  if (!isMediaPathOwnedBy(storagePath, input.tenantId, input.conversationId)) {
    return { ok: false, motivo: 'caminho_invalido' };
  }
  const { error } = await admin.storage
    .from(BUCKET_FROM_CONVERSATION)
    .upload(storagePath, input.bytes, { contentType: input.mime, upsert: false });
  if (error && !/already exists/i.test(error.message) && error.statusCode !== '409') {
    return { ok: false, motivo: 'storage_falhou' };
  }
  return { ok: true, storagePath, mime: input.mime };
}
