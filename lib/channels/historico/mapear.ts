import {
  bodyOf,
  dataDoTimestamp,
  externalIdDeEntrada,
  externalIdDeSaida,
  mediaMimeOf,
  parseChatId,
  resolveMessageType,
  telefoneAlternativoDe,
  type ChatIdentity,
  type WahaPayload,
} from "@/lib/waha/ingest";
import { chatIdFromWaMessageId } from "@/lib/waha/message-id";

export type MediaStatus = "pendente" | "fora_do_escopo";

export interface LinhaDeMensagemImportada {
  external_id: string;
  direction: "inbound" | "outbound";
  type: string;
  body: string | null;
  sent_at: string;
  status: "delivered" | "sent";
  sent_via: "external_device";
  media_mime: string | null;
  metadata: { historico_importado: "true"; media_status?: MediaStatus; importacao_id?: string };
  organization_id: string;
  conversation_id: string;
  channel_session_id: string;
  contact_id: string;
}

export interface ContextoDaImportacao {
  orgId: string;
  sessionId: string;
  contactId: string;
  conversationId: string;
}

const WITH_MEDIA_DOWNLOADED = new Set(["image", "audio"]);
const WITH_MEDIA_OUTSIDE = new Set(["video", "document", "sticker"]);

function statusOfMedia(typeLocal: string): MediaStatus | null {
  if (WITH_MEDIA_DOWNLOADED.has(typeLocal)) return "pendente";
  if (WITH_MEDIA_OUTSIDE.has(typeLocal)) return "fora_do_escopo";
  return null;
}

export function mapearMensagemDoAcervo(
  p: WahaPayload,
  ctx: ContextoDaImportacao,
): LinhaDeMensagemImportada {
  const output = p.fromMe === true;
  const typeLocal2 = resolveMessageType(p);
  const media = statusOfMedia(typeLocal2);
  const externalId = output ? externalIdDeSaida(p) : externalIdDeEntrada(p);
  if (!externalId) throw new Error("archive message without an id");
  return {
    external_id: externalId,
    direction: output ? "outbound" : "inbound",
    type: typeLocal2,
    body: bodyOf(p),
    sent_at: dataDoTimestamp(p.timestamp, new Date(0).toISOString()),
    status: output ? "sent" : "delivered",
    sent_via: "external_device",
    media_mime: mediaMimeOf(p),
    metadata: {
      historico_importado: "true",
      ...(media ? { media_status: media } : {}),
    },
    organization_id: ctx.orgId,
    conversation_id: ctx.conversationId,
    channel_session_id: ctx.sessionId,
    contact_id: ctx.contactId,
  };
}

export function candidatosDeExternalId(p: WahaPayload): string[] {
  const id = p.id;
  if (!id) return [];
  const bare = externalIdDeSaida(p) as string;
  const list: string[] = [];
  if (p.fromMe === true) {
    list.push(bare, id);
  } else {
    list.push(externalIdDeEntrada(p) as string);
    if (id.includes("@s.whatsapp.net_")) list.push(id.replace("@s.whatsapp.net_", "@c.us_"));
    else if (id.includes("@c.us_")) list.push(id.replace("@c.us_", "@s.whatsapp.net_"));
    list.push(bare);
  }
  return [...new Set(list)];
}

export interface IdentidadeDoChat {
  kind: ChatIdentity["kind"];
  phone: string | null;
  lid: string | null;
  chatId: string;
}

export function identidadeDoChat(p: WahaPayload): IdentidadeDoChat {
  const chatId =
    chatIdFromWaMessageId(p.id ?? "") ?? (p.fromMe === true ? (p.to ?? p.from) : p.from) ?? "";
  const parsed = parseChatId(chatId);
  const phone = parsed.kind === "lid" ? telefoneAlternativoDe(p) : parsed.phone;
  return { kind: parsed.kind, phone, lid: parsed.lid, chatId };
}
