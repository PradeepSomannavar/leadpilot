
import { classificarMidiaComLegenda, type TipoDeMidiaComLegenda } from '@/lib/messaging/media/midia-com-legenda';
import { nomeDeArquivoSeguro } from '@/lib/messaging/media/nome-para-envio';
import { MAX_MEDIA_BYTES } from '@/lib/messaging/media/types';


export const BUCKET_DOS_MATERIAIS = 'crm-materiais';


export const BUCKET_DA_CONVERSA = 'whatsapp-media';


export const TAMANHO_MAXIMO_DO_MATERIAL = MAX_MEDIA_BYTES;


export const PREFIXO_DO_MATERIAL_NA_CONVERSA = 'material-';


export type TipoDeMaterial = Extract<TipoDeMidiaComLegenda, 'document' | 'image'>;


const SHAPE_OF_FILE = /^[0-9a-f]{8}-[0-9a-f]{4}-[0-9a-f]{4}-[0-9a-f]{4}-[0-9a-f]{12}\.[a-z0-9]{1,8}$/;


export function materialPertenceAOrganizacao(path: string, orgId: string): boolean {
  const prefix = `${orgId}/`;
  if (!path.startsWith(prefix)) return false;
  return SHAPE_OF_FILE.test(path.slice(prefix.length));
}


export function nomeDoMaterialNaConversa(path: string): string {
  const base = path.split('/').pop() ?? '';
  return `${PREFIXO_DO_MATERIAL_NA_CONVERSA}${base}`;
}


export function nomeDoMaterialParaOCliente(name: string, path: string): string | null {
  const extension = /\.[a-z0-9]{1,8}$/i.exec(path)?.[0] ?? '';
  const base = name.replace(/[\\/]+/g, '-').trim();
  const withExtension = base.toLowerCase().endsWith(extension.toLowerCase()) ? base : `${base}${extension}`;
  return nomeDeArquivoSeguro(withExtension);
}


export function destinoDoMaterialNoConversa(
  orgId: string,
  conversationId: string,
  path: string,
): string {
  return `${orgId}/${conversationId}/${nomeDoMaterialNaConversa(path)}`;
}


function mimeDeclared(mime: string | null | undefined): string | null {
  const clean = (mime ?? '').split(';')[0]!.trim().toLowerCase();
  if (clean === '' || clean === 'application/octet-stream') return null;
  return clean;
}


function pathAsUrl(path: string): string {
  return path.includes('://') ? path : `file:///${path}`;
}


export function tipoDeMaterial(
  path: string,
  mime: string | null | undefined,
): { ok: true; type: TipoDeMaterial; mime: string } | { ok: false; motivo: string } {
  const classified = classificarMidiaComLegenda(pathAsUrl(path), mimeDeclared(mime));
  if (!classified.ok) {
    return {
      ok: false,
      motivo:
        "This material has no identifiable type (no recognized MIME or known extension), and isn't sent: sending it as a \"generic file\" would make the customer receive something nobody knows what it is. Upload the material as a PDF or image.",
    };
  }
  if (classified.type !== 'document' && classified.type !== 'image') {
    return {
      ok: false,
      motivo:
        `This material is ${classified.type} — company material is sent as a DOCUMENT (PDF, spreadsheet, presentation) or IMAGE. Convert the file before adding it.`,
    };
  }
  return { ok: true, type: classified.type, mime: classified.mime };
}


export function materialCompativelComCanal(
  type: TipoDeMaterial,
  mime: string,
  channel: string | null | undefined,
): boolean {
  if ((channel ?? '').toLowerCase() !== 'instagram') return true;
  return type === 'image' || mime === 'application/pdf';
}


export function motivoIncompativelComCanal(channel: string): string {
  return (
    `This conversation's channel is ${channel}, which only delivers PDFs and images. This material can't be sent here — offer the content as text or say the company sends the file through another channel.`
  );
}


export function tamanhoLegivel(bytes: number): string {
  if (bytes >= 1024 * 1024) return `${Math.round((bytes / (1024 * 1024)) * 10) / 10} MB`;
  if (bytes >= 1024) return `${Math.round(bytes / 1024)} KB`;
  return `${bytes} B`;
}
