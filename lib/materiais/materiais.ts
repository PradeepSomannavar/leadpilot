/**
 * O MATERIAL DA EMPRESA — as regras que o turno, o handler de envio e a futura
 * tela compartilham (#4129).
 */
import { classificarMidiaComLegenda, type TipoDeMidiaComLegenda } from '@/lib/messaging/media/midia-com-legenda';
import { nomeDeArquivoSeguro } from '@/lib/messaging/media/nome-para-envio';
import { MAX_MEDIA_BYTES } from '@/lib/messaging/media/types';

/** O bucket PRIVADO dos materiais (migration 9222). */
export const BUCKET_DOS_MATERIAIS = 'crm-materiais';

/** O bucket em que a cópia da conversa mora — o mesmo das fotos e de toda mídia. */
export const BUCKET_DA_CONVERSA = 'whatsapp-media';

/** O teto do bucket e o do upload do Inbox: o material não é maior que uma mídia. */
export const TAMANHO_MAXIMO_DO_MATERIAL = MAX_MEDIA_BYTES;

/** O prefixo do arquivo copiado na pasta da conversa. */
export const PREFIXO_DO_MATERIAL_NA_CONVERSA = 'material-';

/** O que o material pode ser enviado como. */
export type TipoDeMaterial = Extract<TipoDeMidiaComLegenda, 'document' | 'image'>;

/** A forma do arquivo que a rota de upload grava em `crm-materiais`. */
const FORMA_DO_ARQUIVO = /^[0-9a-f]{8}-[0-9a-f]{4}-[0-9a-f]{4}-[0-9a-f]{4}-[0-9a-f]{12}\.[a-z0-9]{1,8}$/;

/** O caminho É desta organização, na forma que a rota de upload gera? */
export function materialPertenceAOrganizacao(caminho: string, orgId: string): boolean {
  const prefixo = `${orgId}/`;
  if (!caminho.startsWith(prefixo)) return false;
  return FORMA_DO_ARQUIVO.test(caminho.slice(prefixo.length));
}

/** O nome que o arquivo do material recebe na pasta da conversa. */
export function nomeDoMaterialNaConversa(caminho: string): string {
  const base = caminho.split('/').pop() ?? '';
  return `${PREFIXO_DO_MATERIAL_NA_CONVERSA}${base}`;
}

/**
 * O nome com que o CLIENTE recebe o arquivo: o nome que a empresa deu ao
 * material, com a extensão do arquivo guardado.
 */
export function nomeDoMaterialParaOCliente(nome: string, caminho: string): string | null {
  const extensao = /\.[a-z0-9]{1,8}$/i.exec(caminho)?.[0] ?? '';
  const base = nome.replace(/[\\/]+/g, '-').trim();
  const comExtensao = base.toLowerCase().endsWith(extensao.toLowerCase()) ? base : `${base}${extensao}`;
  return nomeDeArquivoSeguro(comExtensao);
}

/** O destino da cópia: `whatsapp-media/<org>/<conversa>/material-<arquivo>`. */
export function destinoDoMaterialNoConversa(
  orgId: string,
  conversationId: string,
  caminho: string,
): string {
  return `${orgId}/${conversationId}/${nomeDoMaterialNaConversa(caminho)}`;
}

/** O MIME EFETIVO do material, com o `octet-stream` rebaixado a "não declarado". */
function mimeDeclarado(mime: string | null | undefined): string | null {
  const limpo = (mime ?? '').split(';')[0]!.trim().toLowerCase();
  if (limpo === '' || limpo === 'application/octet-stream') return null;
  return limpo;
}

/** O caminho como URL — para a régua ÚNICA poder ler a extensão. */
function caminhoComoUrl(caminho: string): string {
  return caminho.includes('://') ? caminho : `file:///${caminho}`;
}

/** O tipo COM QUE este material pode sair, ou o motivo da recusa. */
export function tipoDeMaterial(
  caminho: string,
  mime: string | null | undefined,
): { ok: true; type: TipoDeMaterial; mime: string } | { ok: false; motivo: string } {
  const classificada = classificarMidiaComLegenda(caminhoComoUrl(caminho), mimeDeclarado(mime));
  if (!classificada.ok) {
    return {
      ok: false,
      motivo:
        "This material has no identifiable type (no recognized MIME or known extension), and isn't sent: sending it as a \"generic file\" would make the customer receive something nobody knows what it is. Upload the material as a PDF or image.",
    };
  }
  if (classificada.type !== 'document' && classificada.type !== 'image') {
    return {
      ok: false,
      motivo:
        `This material is ${classificada.type} — company material is sent as a DOCUMENT (PDF, spreadsheet, presentation) or IMAGE. Convert the file before adding it.`,
    };
  }
  return { ok: true, type: classificada.type, mime: classificada.mime };
}

/** O canal entrega este material? */
export function materialCompativelComCanal(
  type: TipoDeMaterial,
  mime: string,
  canal: string | null | undefined,
): boolean {
  if ((canal ?? '').toLowerCase() !== 'instagram') return true;
  return type === 'image' || mime === 'application/pdf';
}

/** O motivo, em texto que o MODELO lê, de o canal não aceitar este material. */
export function motivoIncompativelComCanal(canal: string): string {
  return (
    `This conversation's channel is ${canal}, which only delivers PDFs and images. This material can't be sent here — offer the content as text or say the company sends the file through another channel.`
  );
}

/** Bytes em texto curto para a mensagem de recusa. */
export function tamanhoLegivel(bytes: number): string {
  if (bytes >= 1024 * 1024) return `${Math.round((bytes / (1024 * 1024)) * 10) / 10} MB`;
  if (bytes >= 1024) return `${Math.round(bytes / 1024)} KB`;
  return `${bytes} B`;
}
