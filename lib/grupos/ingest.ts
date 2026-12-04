
import type { SupabaseClient } from "@supabase/supabase-js";

import { marcarConversaComMensagem } from "@/lib/channels/marcar-conversa";
import { canonicalPhoneBR, phoneLookupVariants } from "@/lib/channels/phone-variants";
import { nomeDoContato } from "@/lib/contacts/rotulo-do-contato";
import { grupoLiberaIa } from "@/lib/grupos/ia-no-grupo";
import { logger } from "@/lib/logger";
import { CHAVE_DAS_MENCOES, textoComMencoesResolvidas } from "@/lib/messaging/mencoes-de-grupo";
import { remetenteDeGrupoSchema, type RemetenteDeGrupo } from "@/lib/messaging/remetente-de-grupo";
import { previaDaMensagem } from "@/lib/messaging/previa-da-mensagem";

export interface EntradaDeGrupo {
  organizationId: string;
  channelSessionId: string;
  groupChatId: string;
  direction: "inbound" | "outbound";
  externalId: string;
  type: string;
  body: string | null;
  mediaUrl: string | null;
  mediaMime: string | null;
  sentAt: string;
  remetente: RemetenteDeGrupo | null;

  mencoes?: RemetenteDeGrupo[];
  rawType: string | null;

  temMidia?: boolean;
}

export interface IngestDeGrupoDb {
  grupoLigado(
    org: string,
    session: string,
    chatId: string,
  ): Promise<
    {
      id: string;
      subject: string | null;
      contactId: string | null;
      conversationId: string | null;

      iaResponde: boolean;
    } | null
  >;
  criarContatoDoGrupo(org: string, chatId: string, subject: string | null): Promise<string>;

  criarConversaDoGrupo(
    org: string,
    session: string,
    contactId: string,
    chatId: string,
    startedIn: string,
  ): Promise<string>;
  vincular(org: string, groupId: string, contactId: string, conversationId: string): Promise<void>;

  inserirMensagem(row: Record<string, unknown>): Promise<{ status: "ok" | "duplicada"; messageId: string | null }>;

  rotulosDasMencoes(org: string, mentions: RemetenteDeGrupo[]): Promise<RemetenteDeGrupo[]>;

  reabrirSeFechada(org: string, conversationId: string, messageId?: string, when?: string): Promise<void>;
  /**
   * `direction` vai no fim porque o carimbo compartilhado
   * (`fn_mark_conversation_message`) move `last_inbound_at` OU `last_outbound_at` …
   */
  marcarConversa(
    org: string,
    conversationId: string,
    preview: string,
    whenLocal: string,
    direction: "inbound" | "outbound",
  ): Promise<void>;
  /**
   * #2729 — o turno do agente para o grupo que liberou a IA. É o MESMO evento
   * (`ai_agent.dispatch_requested`) e o MESMO payload da conversa individual …
   */
  pedirDespachoDeIa(e: {
    organizationId: string;
    conversationId: string;
    contactId: string;
    channelSessionId: string;
    messageId: string;
  }): Promise<void>;
}

export async function gravarMensagemDeGrupo(
  db: IngestDeGrupoDb,
  e: EntradaDeGrupo,
): Promise<"gravada" | "grupo_desligado" | "duplicada" | "vazia"> {
  if (!e.body && !e.mediaUrl && !e.temMidia) return "vazia";
  const group = await db.grupoLigado(e.organizationId, e.channelSessionId, e.groupChatId);
  if (!group) return "grupo_desligado";

  let contactId = group.contactId;
  let conversationId = group.conversationId;
  if (!contactId || !conversationId) {
    contactId ??= await db.criarContatoDoGrupo(e.organizationId, e.groupChatId, group.subject);
    conversationId ??= await db.criarConversaDoGrupo(
      e.organizationId,
      e.channelSessionId,
      contactId,
      e.groupChatId,
      e.sentAt,
    );
    await db.vincular(e.organizationId, group.id, contactId, conversationId);
  }



  const sender = e.direction === "inbound" && e.remetente ? remetenteDeGrupoSchema.safeParse(e.remetente) : null;


  const mentionsLocal = e.mencoes?.length ? await db.rotulosDasMencoes(e.organizationId, e.mencoes) : [];
  const now = new Date().toISOString();
  const result = await db.inserirMensagem({
    organization_id: e.organizationId,
    conversation_id: conversationId,
    channel_session_id: e.channelSessionId,
    contact_id: contactId,
    external_id: e.externalId,
    type: e.type,
    direction: e.direction,
    status: e.direction === "inbound" ? "delivered" : "sent",
    body: e.body,
    media_url: e.mediaUrl,
    media_mime: e.mediaMime,
    sent_via: "external_device",
    sent_at: e.sentAt,
    delivered_at: e.direction === "inbound" ? now : null,
    metadata: {


      raw_type: e.rawType,
      ...(sender?.success ? { group_sender: sender.data } : {}),
      ...(mentionsLocal.length > 0 ? { [CHAVE_DAS_MENCOES]: mentionsLocal } : {}),
    },
  });
  if (result.status === "duplicada") return "duplicada";
  if (e.direction === "inbound")
    await db.reabrirSeFechada(e.organizationId, conversationId, result.messageId ?? undefined, e.sentAt);



  const preview = previaDaMensagem(textoComMencoesResolvidas(e.body, mentionsLocal), e.type);
  await db.marcarConversa(e.organizationId, conversationId, preview, e.sentAt, e.direction);


  if (e.direction === "inbound" && grupoLiberaIa(group.iaResponde) && result.messageId) {
    await db.pedirDespachoDeIa({
      organizationId: e.organizationId,
      conversationId,
      contactId,
      channelSessionId: e.channelSessionId,
      messageId: result.messageId,
    });
  }
  return "gravada";
}

/** Implementação real. `admin` é service role: toda consulta filtra `organization_id`. */
export function criarIngestDeGrupoDb(admin: SupabaseClient): IngestDeGrupoDb {
  return {
    async grupoLigado(org, session, chatId) {
      const { data, error } = await admin
        .from("channel_session_groups")
        .select("id, subject, contact_id, conversation_id, ia_responde")
        .eq("organization_id", org)
        .eq("channel_session_id", session)
        .eq("group_chat_id", chatId)
        .eq("enabled", true)
        .maybeSingle();


      if (error) {
        logger.warn("[grupos.ingest] chave do grupo não lida; mensagem descartada", {
          organization_id: org,
          causa: error.message,
        });
        return null;
      }
      const r =
        data as
          | {
              id: string;
              subject: string | null;
              contact_id: string | null;
              conversation_id: string | null;
              ia_responde: boolean | null;
            }
          | null;
      return r
        ? {
            id: r.id,
            subject: r.subject,
            contactId: r.contact_id,
            conversationId: r.conversation_id,


            iaResponde: r.ia_responde === true,
          }
        : null;
    },

    async criarContatoDoGrupo(org, chatId, subject) {
      const nameLocal = subject?.trim() || "Grupo de WhatsApp";
      const { data, error } = await admin
        .from("contacts")
        .insert({
          organization_id: org,
          name: nameLocal,
          display_name: nameLocal,
          kind: "whatsapp_group",
          source: "whatsapp_group",
          source_metadata: { group_chat_id: chatId },
        })
        .select("id")
        .single();
      if (!error) return (data as { id: string }).id;
      if ((error as { code?: string }).code !== "23505") throw error;


      const { data: existing, error: errorRead } = await admin
        .from("contacts")
        .select("id")
        .eq("organization_id", org)
        .eq("kind", "whatsapp_group")
        .eq("source_metadata->>group_chat_id", chatId)
        .maybeSingle();
      if (errorRead) throw errorRead;
      if (!existing) throw error;
      return (existing as { id: string }).id;
    },

    async criarConversaDoGrupo(org, session, contactId, chatId, startedInLocal) {
      const { data, error } = await admin
        .from("conversations")
        .insert({
          organization_id: org,
          contact_id: contactId,
          channel_session_id: session,
          channel: "whatsapp",
          status: "open",
          is_group: true,
          group_chat_id: chatId,


          service_started_at: startedInLocal,
        })
        .select("id")
        .single();
      if (!error) return (data as { id: string }).id;
      if ((error as { code?: string }).code !== "23505") throw error;
      // Mesma corrida do contato. O unique é
      // `conversations_unique_per_contact_session (organization_id, contact_id …
      const { data: existingLocal, error: errorReadLocal } = await admin
        .from("conversations")
        .select("id")
        .eq("organization_id", org)
        .eq("contact_id", contactId)
        .eq("channel_session_id", session)
        .eq("group_chat_id", chatId)
        .maybeSingle();
      if (errorReadLocal) throw errorReadLocal;
      if (!existingLocal) throw error;
      return (existingLocal as { id: string }).id;
    },

    async vincular(org, groupIdLocal, contactId, conversationId) {
      const { error } = await admin
        .from("channel_session_groups")
        .update({ contact_id: contactId, conversation_id: conversationId })
        .eq("organization_id", org)
        .eq("id", groupIdLocal);
      if (error) {
        logger.warn("[grupos.ingest] vínculo do grupo não gravado", {
          organization_id: org,
          grupo_id: groupIdLocal,
          causa: error.message,
        });
      }
    },

    async inserirMensagem(row) {
      const { data, error } = await admin.from("messages").insert(row).select("id").maybeSingle();
      if (error) {
        // `duplicada` vem SEM id: não há mensagem nova, logo não há turno a
        // pedir (#2729) — e o pedido apontaria para uma mensagem que não é deste …
        if ((error as { code?: string }).code === "23505") return { status: "duplicada", messageId: null };
        throw error;
      }

      const id = (data as { id: string } | null)?.id ?? null;
      if (id && row.media_url) {
        const org = row.organization_id as string;
        const { error: errorEvent } = await admin.rpc("emit_event" as never, {
          p_event_type: "media.persist_requested",
          p_entity_kind: "message",
          p_entity_id: id,
          p_payload: { message_id: id, conversation_id: row.conversation_id },
          p_metadata: { source: "grupo_ingest" },
          p_organization_id: org,
        } as never);
        if (errorEvent) {
          logger.warn("[grupos.ingest] persistência de mídia não pedida", {
            organization_id: org,
            message_id: id,
            causa: errorEvent.message,
          });
        }
      }
      return { status: "ok", messageId: id };
    },

    async rotulosDasMencoes(org, mentionsLocal2) {
      const lids = [...new Set(mentionsLocal2.map((m) => m.lid).filter((l): l is string => l !== null))];
      const phones = [...new Set(mentionsLocal2.flatMap((m) => (m.phone ? phoneLookupVariants(m.phone) : [])))];
      if (lids.length === 0 && phones.length === 0) return mentionsLocal2;

      const nameByLid = new Map<string, string>();
      const nameByPhone = new Map<string, string>();
      const readContacts = async (column: "wa_lid" | "phone_number", values: string[]) => {
        if (values.length === 0) return;
        const { data, error } = await admin
          .from("contacts")
          .select("name, display_name, phone_number, wa_lid")
          .eq("organization_id", org)
          .in(column, values)
          // Contato fundido em outro não é a ficha que a tela mostra: o rótulo
          // tem de ser o do sobrevivente, como no `CONTATO_DO_PEER`.
          .is("is_merged_into", null)
          .limit(200);


        if (error) {
          logger.warn("[grupos.ingest] rótulo de menção não lido", {
            organization_id: org,
            coluna: column,
            causa: error.message,
          });
          return;
        }
        for (const rowLocal of (data ?? []) as Array<{
          name: string | null;
          display_name: string | null;
          phone_number: string | null;
          wa_lid: string | null;
        }>) {
          const nameLocal2 = nomeDoContato(rowLocal);
          if (!nameLocal2) continue;
          if (rowLocal.wa_lid) nameByLid.set(rowLocal.wa_lid, nameLocal2);
          if (rowLocal.phone_number) {
            for (const variant of phoneLookupVariants(rowLocal.phone_number)) nameByPhone.set(variant, nameLocal2);
          }
        }
      };


      await readContacts("wa_lid", lids);
      await readContacts("phone_number", phones);

      return mentionsLocal2.map((m) => {
        const byLid = m.lid !== null ? nameByLid.get(m.lid) : undefined;
        const byPhone = m.phone !== null ? nameByPhone.get(canonicalPhoneBR(m.phone)) : undefined;
        return { ...m, name: m.name ?? byLid ?? byPhone ?? null };
      });
    },

    async reabrirSeFechada(org, conversationId, messageId, whenLocal2) {


      const { data, error } = await admin
        .from("conversations")
        .update({
          status: "open",
          status_changed_at: new Date().toISOString(),


          ...(whenLocal2 !== undefined ? { service_started_at: whenLocal2 } : {}),
        })
        .eq("organization_id", org)
        .eq("id", conversationId)
        .eq("is_group", true)
        .in("status", ["closed", "resolved", "archived"])
        .select("service_revision")
        .maybeSingle();
      if (error) {
        logger.warn("[grupos.ingest] conversa de grupo fechada não reaberta", {
          organization_id: org,
          conversation_id: conversationId,
          causa: error.message,
        });
        return;
      }


      const revision = (data as { service_revision: number } | null)?.service_revision;
      if (revision === undefined || revision === null || messageId === undefined) return;
      const { error: errorStamp } = await admin
        .from("messages")
        .update({ service_revision: revision })
        .eq("organization_id", org)
        .eq("conversation_id", conversationId)
        .eq("id", messageId)
        .eq("direction", "inbound")
        .is("service_revision", null);
      if (errorStamp) {
        logger.warn("[grupos.ingest] recebida que reabriu o grupo ficou sem revisão", {
          organization_id: org,
          conversation_id: conversationId,
          message_id: messageId,
          causa: errorStamp.message,
        });
      }
    },

    async marcarConversa(org, conversationId, preview, whenLocal3, direction) {
      await marcarConversaComMensagem(admin, {
        organizationId: org,
        conversationId,
        direction,
        preview,
        at: whenLocal3,
        canal: "grupo",
      });
    },

    async pedirDespachoDeIa(e) {


      const { error } = await admin.rpc("emit_event" as never, {
        p_event_type: "ai_agent.dispatch_requested",
        p_entity_kind: "message",
        p_entity_id: e.messageId,
        p_payload: {
          organization_id: e.organizationId,
          conversation_id: e.conversationId,
          contact_id: e.contactId,
          channel_session_id: e.channelSessionId,
          inbound_message_id: e.messageId,
        },
        p_metadata: { source: "grupo_ingest" },
        p_organization_id: e.organizationId,
      } as never);
      if (error) {
        logger.warn("[grupos.ingest] pedido de turno da IA não emitido", {
          organization_id: e.organizationId,
          conversation_id: e.conversationId,
          message_id: e.messageId,
          causa: error.message,
        });
      }
    },
  };
}
