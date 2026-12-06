
import { classifyMediaWithCaption, type MediaTypeWithCaption } from '@/lib/messaging/media/midia-com-legenda';
import { safeFilename } from '@/lib/messaging/media/nome-para-envio';
import { MAX_MEDIA_BYTES } from '@/lib/messaging/media/types';


export const MATERIALS_BUCKET = 'crm-materiais';


export const CONVERSATION_BUCKET = 'whatsapp-media';


export const MAX_MATERIAL_SIZE = MAX_MEDIA_BYTES;


export const CONVERSATION_MATERIAL_PREFIX = 'material-';


export type MaterialType = Extract<MediaTypeWithCaption, 'document' | 'image'>;


const SHAPE_OF_FILE = /^[0-9a-f]{8}-[0-9a-f]{4}-[0-9a-f]{4}-[0-9a-f]{4}-[0-9a-f]{12}\.[a-z0-9]{1,8}$/;


export function materialBelongsToOrganization(path: string, orgId: string): boolean {
  const prefix = `${orgId}/`;
  if (!path.startsWith(prefix)) return false;
  return SHAPE_OF_FILE.test(path.slice(prefix.length));
}


export function conversationMaterialName(path: string): string {
  const base = path.split('/').pop() ?? '';
  return `${CONVERSATION_MATERIAL_PREFIX}${base}`;
}


export function customerFacingMaterialName(name: string, path: string): string | null {
  const extension = /\.[a-z0-9]{1,8}$/i.exec(path)?.[0] ?? '';
  const base = name.replace(/[\\/]+/g, '-').trim();
  const withExtension = base.toLowerCase().endsWith(extension.toLowerCase()) ? base : `${base}${extension}`;
  return safeFilename(withExtension);
}


export function conversationMaterialDestination(
  orgId: string,
  conversationId: string,
  path: string,
): string {
  return `${orgId}/${conversationId}/${conversationMaterialName(path)}`;
}


function mimeDeclared(mime: string | null | undefined): string | null {
  const clean = (mime ?? '').split(';')[0]!.trim().toLowerCase();
  if (clean === '' || clean === 'application/octet-stream') return null;
  return clean;
}


function pathAsUrl(path: string): string {
  return path.includes('://') ? path : `file:///${path}`;
}


export function materialType(
  path: string,
  mime: string | null | undefined,
): { ok: true; type: MaterialType; mime: string } | { ok: false; motivo: string } {
  const classified = classifyMediaWithCaption(pathAsUrl(path), mimeDeclared(mime));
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


export function isMaterialCompatibleWithChannel(
  type: MaterialType,
  mime: string,
  channel: string | null | undefined,
): boolean {
  if ((channel ?? '').toLowerCase() !== 'instagram') return true;
  return type === 'image' || mime === 'application/pdf';
}


export function incompatibleChannelReason(channel: string): string {
  return (
    `This conversation's channel is ${channel}, which only delivers PDFs and images. This material can't be sent here — offer the content as text or say the company sends the file through another channel.`
  );
}


export function readableSize(bytes: number): string {
  if (bytes >= 1024 * 1024) return `${Math.round((bytes / (1024 * 1024)) * 10) / 10} MB`;
  if (bytes >= 1024) return `${Math.round(bytes / 1024)} KB`;
  return `${bytes} B`;
}
