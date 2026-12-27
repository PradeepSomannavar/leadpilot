import type { SupabaseClient } from "@supabase/supabase-js";

import { canonicalPhoneBR } from "@/lib/channels/phone-variants";
import { summarizeImportError } from "@/lib/channels/history/error-summary";
import { fetchInBatches } from "@/lib/supabase/in-batches";
import { getWahaClient } from "@/lib/waha/client";
import {
  bodyOf,
  isReaction,
  notifyNameOf,
  parseChatId,
  resolveMessageType,
  type WahaPayload,
} from "@/lib/waha/ingest";
import { messagePreview } from "@/lib/messaging/message-preview";
import { CALL_MARGIN_MS, MAX_DOWNLOAD_MS } from "@/lib/channels/history/deadline";
import {
  externalIdCandidates,
  chatIdentity,
  mapArchivedMessage,
  type ImportedMessageRow,
} from "@/lib/channels/history/map";
import {
  crmRecordForChat,
  chatPhonesForRecord,
  type ImportScope,
  type CrmRecord,
} from "@/lib/channels/history/crm-records";
import {
  notifyUnansweredCustomer,
  notifyRecoverySummary,
  closeRecoverySummary,
} from "@/lib/channels/history/outage-notices";
import {
  applyRecoveryEffects,
  type RecoveryInbound,
} from "@/lib/channels/post-entry";

export interface RoundLimit {
  conversas: number;
  mensagens: number;
  chamadas?: number;
}

export const DEFAULT_LIMIT: Required<RoundLimit> = { conversas: 3, mensagens: 300, chamadas: 20 };

export interface ImportCursor {
  indiceConversa: number;
  offsetMensagens: number;
  desde?: number;
  conferida?: boolean;
  fichaContactId?: string | null;
  fichaChatId?: string | null;
  tocadas?: Record<string, RecoveryProgress>;
}

export interface RecoveryProgress {
  contactId: string;
  ultima: "in" | "out";
  em: string;
}

type CursorOfPosition = Required<Omit<ImportCursor, "tocadas">>;

export interface RoundSavedMessage {
  linha: ImportedMessageRow;
  texto: string | null;
  previa: string;
  nome: string | null;
}

export interface RoundOptions {
  prazo?: number;
  relogio?: () => number;
}

export type ImportStatus = "previa" | "aguardando" | "rodando" | "concluida" | "erro" | "cancelada";

export interface RoundResult {
  status: ImportStatus;
  gravadas: number;
  existentes: number;
}

const PAGE_OF_MESSAGES = 100;
const PAGE_OF_CONVERSATIONS = 50;
const SECONDS_BY_DAY = 86_400;
const LIMIT_OF_ATTEMPTS_OF_MEDIA = 3;
const BYTES_OF_CANDIDATES_BY_QUERY = 4096;

interface Import {
  id: string;
  organization_id: string;
  channel_session_id: string;
  status: string;
  dias: number | null;
  escopo?: ImportScope | null;
  origem?: "manual" | "queda" | null;
  desde?: string | null;
  ate?: string | null;
  cursor: Partial<ImportCursor> | null;
  conversas_feitas: number | null;
  mensagens_gravadas: number | null;
  mensagens_existentes: number | null;
  mensagens_ignoradas: number | null;
  midias_baixadas: number | null;
  midias_indisponiveis: number | null;
}

function messageOfError(err: unknown): string {
  if (err instanceof Error) return err.message;
  if (err && typeof err === "object" && typeof (err as { message?: unknown }).message === "string") {
    return (err as { message: string }).message;
  }
  return String(err);
}

export async function runRound(
  admin: SupabaseClient,
  importId: string,
  limitLocal: RoundLimit = DEFAULT_LIMIT,
  options: RoundOptions = {},
): Promise<RoundResult> {
  const { data: read, error: errorOfRead } = await admin
    .from("history_imports")
    .select(
      "id, organization_id, channel_session_id, status, cursor, escopo:scope, origem:origin, dias:days, desde:since_at, ate:until_at, conversas_feitas:conversations_processed, mensagens_gravadas:messages_saved, mensagens_existentes:existing_messages, mensagens_ignoradas:messages_skipped, midias_baixadas:media_downloaded, midias_indisponiveis:media_unavailable, numero_esperado:expected_number, erro:error, evento_de_saida_id:exit_event_id, previa:preview, created_by, created_at, updated_at",
    )
    .eq("id", importId)
    .maybeSingle();
  if (errorOfRead) throw new Error(`importacao_leitura: ${messageOfError(errorOfRead)}`);
  const statusFromDb: Record<string, ImportStatus> = {
    preview: "previa",
    waiting: "aguardando",
    running: "rodando",
    completed: "concluida",
    cancelled: "cancelada",
    error: "erro",
  };
  const statusToDb: Record<string, string> = {
    previa: "preview",
    aguardando: "waiting",
    rodando: "running",
    concluida: "completed",
    cancelada: "cancelled",
    erro: "error",
  };
  const rawImp = read as (Omit<Import, "escopo" | "origem" | "status"> & { status: string; escopo?: string; origem?: string }) | null;
  const imp: Import | null = rawImp
    ? {
        ...rawImp,
        status: statusFromDb[rawImp.status] ?? (rawImp.status as ImportStatus),
        escopo: (rawImp.escopo === "crm_only" ? "so_crm" : rawImp.escopo === "all" ? "todos" : rawImp.escopo) as ImportScope,
        origem: (rawImp.origem === "outage" ? "queda" : rawImp.origem) as Import["origem"],
      }
    : null;
  if (!imp) throw new Error("importacao_nao_encontrada");
  if (imp.status === "concluida") return { status: "concluida", gravadas: 0, existentes: 0 };
  if (imp.status !== "rodando") throw new Error("importacao_nao_esta_rodando");

  const cursorSaved = imp.cursor ?? {};
  const scope: ImportScope = imp.escopo ?? "todos";
  const sourceOfDrop = imp.origem === "queda";
  const sinceOfRow = imp.desde ? Math.floor(Date.parse(imp.desde) / 1000) : null;
  const untilSeconds = imp.ate ? Math.floor(Date.parse(imp.ate) / 1000) : null;
  const insideOfEnd = (p: WahaPayload) =>
    untilSeconds === null || (typeof p.timestamp === "number" && p.timestamp < untilSeconds);
  const cursor: CursorOfPosition = {
    indiceConversa: cursorSaved.indiceConversa ?? 0,
    offsetMensagens: cursorSaved.offsetMensagens ?? 0,
    desde:
      cursorSaved.desde ??
      sinceOfRow ??
      Math.floor(Date.now() / 1000) - (imp.dias ?? 0) * SECONDS_BY_DAY,
    conferida: cursorSaved.conferida ?? false,
    fichaContactId: cursorSaved.fichaContactId ?? null,
    fichaChatId: cursorSaved.fichaChatId ?? null,
  };
  let touchedItems: Record<string, RecoveryProgress> = sourceOfDrop ? { ...(cursorSaved.tocadas ?? {}) } : {};
  const cursorToSave = (): ImportCursor => {
    const { fichaContactId: recordContactId, fichaChatId: recordChatId, ...position } = cursor;
    const base: ImportCursor =
      recordContactId && recordChatId ? { ...position, fichaContactId: recordContactId, fichaChatId: recordChatId } : position;
    return sourceOfDrop ? { ...base, tocadas: touchedItems } : base;
  };
  const goToConversation = (positionLocal: number) => {
    cursor.indiceConversa = positionLocal;
    cursor.offsetMensagens = 0;
    cursor.conferida = false;
    cursor.fichaContactId = null;
    cursor.fichaChatId = null;
  };
  const thisLocal = { conversas: 0, gravadas: 0, existentes: 0, ignoradas: 0 };
  const media = { baixadas: 0, indisponiveis: 0 };

  const save = async (extra: Record<string, unknown>): Promise<ImportStatus | null> => {
    const dbExtra: Record<string, unknown> = { ...extra };
    if (typeof dbExtra.status === "string" && statusToDb[dbExtra.status]) {
      dbExtra.status = statusToDb[dbExtra.status];
    }
    if ("erro" in dbExtra) {
      dbExtra.error = dbExtra.erro;
      delete dbExtra.erro;
    }
    const { data, error } = await admin
      .from("history_imports")
      .update({
        cursor: cursorToSave(),
        conversations_processed: (imp.conversas_feitas ?? 0) + thisLocal.conversas,
        messages_saved: (imp.mensagens_gravadas ?? 0) + thisLocal.gravadas,
        existing_messages: (imp.mensagens_existentes ?? 0) + thisLocal.existentes,
        messages_skipped: (imp.mensagens_ignoradas ?? 0) + thisLocal.ignoradas,
        media_downloaded: (imp.midias_baixadas ?? 0) + media.baixadas,
        media_unavailable: (imp.midias_indisponiveis ?? 0) + media.indisponiveis,
        updated_at: new Date().toISOString(),
        ...dbExtra,
      } as never)
      .eq("id", importId)
      .eq("status", "running")
      .select("id");
    if (error) throw new Error(`importacao_gravacao: ${messageOfError(error)}`);
    if ((data ?? []).length > 0) return null;
    const { data: current, error: errorOfCurrent } = await admin
      .from("history_imports")
      .select("status")
      .eq("id", importId)
      .maybeSingle();
    if (errorOfCurrent) throw new Error(`importacao_leitura: ${messageOfError(errorOfCurrent)}`);
    const curStatus = (current as { status?: string } | null)?.status;
    return (curStatus ? statusFromDb[curStatus] ?? (curStatus as ImportStatus) : null) ?? "cancelada";
  };

  const registerRecovered = async (
    target: { contactId: string; conversationId: string },
    storedItems: RoundSavedMessage[],
  ) => {
    for (const g of storedItems) {
      const received = g.linha.direction === "inbound";
      if (received) {
        const entry: RecoveryInbound = {
          organizationId: imp.organization_id,
          contactId: target.contactId,
          conversationId: target.conversationId,
          messageId: null,
          channelSessionId: imp.channel_session_id,
          texto: g.texto,
          nomeDoContato: g.nome,
          requestId: `recuperacao:${imp.id}:${g.linha.external_id}`,
          origem: "historico_queda",
          enviadaEm: g.linha.sent_at,
          previa: g.previa,
        };
        await applyRecoveryEffects(admin, entry);
      }
      const currentLocal = touchedItems[target.conversationId];
      if (!currentLocal || g.linha.sent_at >= currentLocal.em) {
        touchedItems = {
          ...touchedItems,
          [target.conversationId]: {
            contactId: target.contactId,
            ultima: received ? "in" : "out",
            em: g.linha.sent_at,
          },
        };
      }
    }
  };

  const notifyEndOfDrop = async (status: "concluida" | "erro", errorLocal?: string) => {
    if (!sourceOfDrop) return;
    const organizationId = imp.organization_id;
    const channelSessionId = imp.channel_session_id;
    if (status === "erro") {
      await notifyRecoverySummary(admin, {
        organizationId,
        channelSessionId,
        motivo: "erro",
        erro: summarizeImportError(errorLocal ?? ""),
      });
      return;
    }
    for (const [conversationId, touched] of Object.entries(touchedItems)) {
      if (touched.ultima !== "in") continue;
      const { data: conversation, error: errorOfConversation } = await admin
        .from("conversations")
        .select("last_outbound_at")
        .eq("organization_id", organizationId)
        .eq("id", conversationId)
        .maybeSingle();
      if (errorOfConversation) continue;
      const lastOutput = (conversation as { last_outbound_at: string | null } | null)?.last_outbound_at ?? null;
      if (lastOutput && Date.parse(lastOutput) >= Date.parse(touched.em)) continue;
      await notifyUnansweredCustomer(admin, { organizationId, conversationId, contactId: touched.contactId });
    }
    const messages = (imp.mensagens_gravadas ?? 0) + thisLocal.gravadas;
    if (messages > 0) {
      await notifyRecoverySummary(admin, {
        organizationId,
        channelSessionId,
        motivo: "concluida",
        mensagens: messages,
        conversas: Object.keys(touchedItems).length,
        desde: imp.desde ?? undefined,
        ate: imp.ate ?? undefined,
      });
    } else {
      await closeRecoverySummary(admin, { organizationId, channelSessionId });
    }
  };

  const close = async (
    status: "rodando" | "concluida" | "erro",
    extra: Record<string, unknown> = {},
  ): Promise<RoundResult> => {
    const other = await save(status === "rodando" ? extra : { status, ...extra });
    if (other === null && status !== "rodando") {
      await notifyEndOfDrop(status, typeof extra.erro === "string" ? extra.erro : undefined);
    }
    return { status: other ?? status, gravadas: thisLocal.gravadas, existentes: thisLocal.existentes };
  };

  let cursorStable: CursorOfPosition = { ...cursor };
  let stable = { ...thisLocal };
  const settle = () => {
    cursorStable = { ...cursor };
    stable = { ...thisLocal };
  };

  const limitOfCalls = limitLocal.chamadas ?? DEFAULT_LIMIT.chamadas;
  let calls = 0;
  let processed = 0;
  const clock = options.relogio ?? Date.now;
  const withoutTime = () => options.prazo !== undefined && options.prazo - clock() < CALL_MARGIN_MS;
  const inLimit = () =>
    thisLocal.conversas >= limitLocal.conversas ||
    processed >= limitLocal.mensagens ||
    calls >= limitOfCalls ||
    withoutTime();

  try {
    const channel = getWahaClient();
    if (!channel) throw new Error("canal_nao_configurado");
    const { data: sessionLocal, error: errorOfSession } = await admin
      .from("channel_sessions")
      .select("waha_session_name")
      .eq("id", imp.channel_session_id)
      .eq("organization_id", imp.organization_id)
      .maybeSingle();
    if (errorOfSession) throw new Error(`sessao_leitura: ${messageOfError(errorOfSession)}`);
    const nameInChannel = (sessionLocal as { waha_session_name?: string } | null)?.waha_session_name;
    if (!nameInChannel) throw new Error("sessao_nao_encontrada");

    for (;;) {
      if (inLimit()) return await close("rodando");

      const offsetOfPage = cursor.indiceConversa;
      calls += 1;
      const page = await channel.paginaDeConversas(nameInChannel, {
        limit: PAGE_OF_CONVERSATIONS,
        offset: offsetOfPage,
      });
      if (page.lidas === 0) return await close("concluida", { erro: null });

      for (const conversationLocal of page.conversas) {
        if (conversationLocal.posicao < cursor.indiceConversa) continue;
        if (conversationLocal.posicao > cursor.indiceConversa) goToConversation(conversationLocal.posicao);

        if (conversationLocal.ultimaEm !== null && conversationLocal.ultimaEm < cursor.desde) {
          goToConversation(cursor.indiceConversa + 1);
          settle();
          continue;
        }

        let targetLocal: { contactId: string; conversationId: string } | null = null;
        let recordOfConversation: CrmRecord | null | undefined;
        let ignored = false;
        const checked = new Set<string>();
        let phoneOfChat: string | null | undefined;
        for (;;) {
          if (inLimit()) return await close("rodando");
          if (phoneOfChat === undefined) {
            const lidOfChat = parseChatId(conversationLocal.chatId).lid;
            phoneOfChat = null;
            if (lidOfChat) {
              calls += 1;
              phoneOfChat = await channel.resolvePhoneForLid(nameInChannel, lidOfChat, { falhaLanca: true });
              continue;
            }
          }
          const limitLocal2 = Math.min(PAGE_OF_MESSAGES, limitLocal.mensagens - processed);
          calls += 1;
          const { mensagens: messagesLocal, lidas: readItems } = await channel.paginaDeMensagens(nameInChannel, conversationLocal.chatId, {
            limit: limitLocal2,
            offset: cursor.offsetMensagens,
            desde: cursor.desde,
          });
          if (
            scope === "so_crm" &&
            recordOfConversation === undefined &&
            cursor.fichaContactId &&
            cursor.fichaChatId === conversationLocal.chatId
          ) {
            recordOfConversation = { contactId: cursor.fichaContactId };
          }
          if (scope === "so_crm" && recordOfConversation === undefined) {
            recordOfConversation = await crmRecordForChat(admin, {
              organizationId: imp.organization_id,
              telefones: chatPhonesForRecord(conversationLocal.chatId, phoneOfChat ?? null, messagesLocal),
              lid: parseChatId(conversationLocal.chatId).lid,
            });
            if (recordOfConversation) {
              cursor.fichaContactId = recordOfConversation.contactId;
              cursor.fichaChatId = conversationLocal.chatId;
            }
            if (recordOfConversation === null) {
              thisLocal.ignoradas += readItems;
              ignored = true;
              break;
            }
          }
          if (readItems === 0) {
            if (cursor.conferida || cursor.offsetMensagens === 0) break;
            cursor.conferida = true;
            cursor.offsetMensagens = 0;
            settle();
            continue;
          }

          if (!cursor.conferida) {
            const pendingCheck = messagesLocal.filter((p) => p.id && !isReaction(p));
            if (pendingCheck.length > 0 && (await holderDeletedInPage(admin, imp, conversationLocal.chatId, phoneOfChat, pendingCheck, checked))) {
              thisLocal.ignoradas += cursor.offsetMensagens + readItems;
              break;
            }
            processed += readItems;
            cursor.offsetMensagens += readItems;
            settle();
            continue;
          }

          const ignoredBefore = thisLocal.ignoradas;
          const existingBefore = thisLocal.existentes;
          thisLocal.ignoradas += readItems - messagesLocal.length;
          const validItems: WahaPayload[] = [];
          for (const p of messagesLocal) {
            if (!p.id || isReaction(p)) thisLocal.ignoradas += 1;
            else if (!insideOfEnd(p)) thisLocal.ignoradas += 1;
            else validItems.push(p);
          }
          if (validItems.length > 0 && (await holderDeletedInPage(admin, imp, conversationLocal.chatId, phoneOfChat, validItems, checked))) {
            thisLocal.ignoradas += validItems.length;
            break;
          }
          if (validItems.length > 0) {
            const record = recordOfConversation;
            targetLocal ??=
              scope === "so_crm"
                ? record
                  ? { contactId: record.contactId, conversationId: await ensureConversationOfContact(admin, imp, record.contactId, conversationLocal.ultimaEm) }
                  : null
                : await ensureContactAndConversation(admin, imp, conversationLocal.chatId, conversationLocal.ultimaEm, validItems);
            if (!targetLocal) {
              thisLocal.ignoradas += validItems.length;
            } else {
              const storedItemsNow = await saveMessages(admin, imp, targetLocal, validItems, thisLocal);
              if (sourceOfDrop) {
                await registerRecovered(targetLocal, storedItemsNow);
              }
              const complete = await resolveMedia(admin, imp, channel, nameInChannel, conversationLocal.chatId, targetLocal.conversationId, validItems, {
                noTeto: inLimit,
                contarChamada: () => {
                  calls += 1;
                },
                midias: media,
              });
              if (!complete) {
                Object.assign(cursor, cursorStable);
                thisLocal.ignoradas = ignoredBefore;
                thisLocal.existentes = existingBefore;
                return await close("rodando");
              }
            }
          }
          processed += readItems;
          cursor.offsetMensagens += readItems;
          settle();
        }

        if (ignored) {
          goToConversation(cursor.indiceConversa + 1);
          settle();
          continue;
        }
        thisLocal.conversas += 1;
        goToConversation(cursor.indiceConversa + 1);
        settle();
        if (inLimit()) return await close("rodando");
      }

      if (offsetOfPage + page.lidas > cursor.indiceConversa) goToConversation(offsetOfPage + page.lidas);
      settle();
    }
  } catch (err) {
    Object.assign(cursor, cursorStable);
    Object.assign(thisLocal, { ...stable, gravadas: thisLocal.gravadas });
    return await close("erro", { erro: messageOfError(err).slice(0, 500) });
  }
}

async function holderDeletedInPage(
  admin: SupabaseClient,
  imp: Import,
  chatId: string,
  phoneOfChatLocal: string | null,
  messagesLocal2: WahaPayload[],
  checkedLocal: Set<string>,
): Promise<boolean> {
  const phones = new Set<string>();
  const lids = new Set<string>();
  const note = (phone: string | null, lid: string | null) => {
    if (phone) phones.add(canonicalPhoneBR(phone));
    if (lid) lids.add(lid);
  };
  const noteJid = (jid: string | null | undefined) => {
    if (!jid) return;
    const p = parseChatId(jid);
    note(p.phone, p.lid);
  };
  noteJid(chatId);
  note(phoneOfChatLocal, null);
  for (const p of messagesLocal2) {
    const id = chatIdentity(p);
    note(id.phone, id.lid);
    noteJid(id.chatId);
    noteJid(p._data?.key?.remoteJidAlt);
    noteJid(p._data?.key?.participantAlt);
  }
  const questions = [
    ...[...phones].map((t) => ({ chave: `t:${t}`, p_telefone: t, p_lid: null })),
    ...[...lids].map((l) => ({ chave: `l:${l}`, p_telefone: null, p_lid: l })),
  ].filter((q) => !checkedLocal.has(q.chave));
  for (const { chave: keyLocal, p_telefone: pPhone, p_lid } of questions) {
    const { data: deleted, error } = await admin.rpc("fn_data_subject_erased_on_request" as never, {
      p_org: imp.organization_id,
      p_telefone: pPhone,
      p_lid,
    } as never);
    if (error) throw new Error(`fn_titular_apagado_a_pedido: ${messageOfError(error)}`);
    if (typeof deleted !== "boolean") throw new Error("fn_titular_apagado_a_pedido: response without a boolean");
    if (deleted) return true;
    checkedLocal.add(keyLocal);
  }
  return false;
}

async function ensureContactAndConversation(
  admin: SupabaseClient,
  imp: Import,
  chatId: string,
  lastIn: number | null,
  messagesLocal3: WahaPayload[],
): Promise<{ contactId: string; conversationId: string } | null> {
  const identities = messagesLocal3.map(chatIdentity);
  const id = identities.find((x) => x.phone) ?? identities[0];
  if (!id || (id.kind !== "phone" && id.kind !== "lid")) return null;
  const name = messagesLocal3
    .filter((p) => p.fromMe !== true)
    .map((p) => notifyNameOf(p)?.trim().slice(0, 200) || null)
    .find((n) => n) ?? null;

  const { data: contactId, error: errorOfContact } = await admin.rpc("fn_upsert_wa_contact" as never, {
    p_org: imp.organization_id,
    p_kind: id.kind,
    p_phone: id.phone ? canonicalPhoneBR(id.phone) : null,
    p_lid: id.kind === "lid" ? id.lid : null,
    p_chat_id: chatId,
    p_notify: name,
  } as never);
  if (errorOfContact) throw new Error(`fn_upsert_wa_contact: ${messageOfError(errorOfContact)}`);
  if (!contactId) return null;

  const conversationId = await ensureConversationOfContact(admin, imp, contactId as string, lastIn);
  return { contactId: contactId as string, conversationId };
}

async function ensureConversationOfContact(
  admin: SupabaseClient,
  imp: Import,
  contactId: string,
  lastInLocal: number | null,
): Promise<string> {
  const { data: conversationId, error: errorOfConversationLocal } = await admin.rpc(
    "fn_upsert_imported_wa_conversation" as never,
    {
      p_org: imp.organization_id,
      p_contact: contactId,
      p_session: imp.channel_session_id,
      p_last_message_at: lastInLocal !== null ? new Date(lastInLocal * 1000).toISOString() : null,
    } as never,
  );
  if (errorOfConversationLocal) throw new Error(`fn_upsert_wa_conversation_importada: ${messageOfError(errorOfConversationLocal)}`);
  if (!conversationId) throw new Error("fn_upsert_wa_conversation_importada: no id");
  return conversationId as string;
}

async function saveMessages(
  admin: SupabaseClient,
  imp: Import,
  targetLocal2: { contactId: string; conversationId: string },
  messagesLocal4: WahaPayload[],
  account: { gravadas: number; existentes: number },
): Promise<RoundSavedMessage[]> {
  const candidates = messagesLocal4.map(externalIdCandidates);
  const { data: found, error: errorOfQuery } = await fetchInBatches(
    [...new Set(candidates.flat())],
    (batch) =>
      admin
        .from("messages")
        .select("external_id, metadata")
        .eq("organization_id", imp.organization_id)
        .in("external_id", batch),
    { bytesPorLote: BYTES_OF_CANDIDATES_BY_QUERY },
  );
  if (errorOfQuery) throw new Error(`messages_consulta: ${messageOfError(errorOfQuery)}`);
  const rowsFound = (found ?? []) as Array<{ external_id: string | null; metadata?: Record<string, unknown> | null }>;
  const already = new Set(rowsFound.map((m) => m.external_id));
  const own = new Set(
    rowsFound.filter((m) => m.metadata?.importacao_id === imp.id).map((m) => m.external_id),
  );

  const newLocal: Array<{ linha: ImportedMessageRow; p: WahaPayload }> = [];
  const seenItems = new Set<string>();
  messagesLocal4.forEach((p, i) => {
    const mapped = mapArchivedMessage(p, {
      orgId: imp.organization_id,
      sessionId: imp.channel_session_id,
      contactId: targetLocal2.contactId,
      conversationId: targetLocal2.conversationId,
    });
    const row = { ...mapped, metadata: { ...mapped.metadata, importacao_id: imp.id } };
    const ofCandidate = candidates[i] ?? [];
    if (ofCandidate.some((c) => own.has(c))) return;
    if (ofCandidate.some((c) => already.has(c)) || seenItems.has(row.external_id)) {
      account.existentes += 1;
      return;
    }
    seenItems.add(row.external_id);
    newLocal.push({ linha: row, p });
  });
  if (newLocal.length === 0) return [];

  const { error: errorOfBatch } = await admin
    .from("messages")
    .insert(newLocal.map((n) => n.linha) as never);
  if (!errorOfBatch) {
    account.gravadas += newLocal.length;
    return newLocal.map(asStored);
  }
  if ((errorOfBatch as { code?: string }).code !== "23505") {
    throw new Error(`messages_insert: ${messageOfError(errorOfBatch)}`);
  }

  const storedItemsLocal: Array<{ linha: ImportedMessageRow; p: WahaPayload }> = [];
  for (const n of newLocal) {
    const { error } = await admin.from("messages").insert(n.linha as never);
    if (!error) {
      account.gravadas += 1;
      storedItemsLocal.push(n);
    } else if ((error as { code?: string }).code === "23505") account.existentes += 1;
    else throw new Error(`messages_insert: ${messageOfError(error)}`);
  }
  return storedItemsLocal.map(asStored);
}

function asStored(n: { linha: ImportedMessageRow; p: WahaPayload }): RoundSavedMessage {
  const text = bodyOf(n.p);
  return {
    linha: n.linha,
    texto: text,
    previa: messagePreview(text, resolveMessageType(n.p)),
    nome: n.p.fromMe === true ? null : (notifyNameOf(n.p)?.trim().slice(0, 200) || null),
  };
}

type ChannelOfMedia = {
  baixarMidiaDaMensagem(
    session: string,
    chatId: string,
    messageId: string,
    opts?: { tetoMs?: number },
  ): Promise<{ url: string | null; erro: boolean }>;
};

async function resolveMedia(
  admin: SupabaseClient,
  imp: Import,
  channelLocal: ChannelOfMedia,
  nameInChannelLocal: string,
  chatId: string,
  conversationId: string,
  messagesLocal5: WahaPayload[],
  ctl: {
    noTeto: () => boolean;
    contarChamada: () => void;
    midias: { baixadas: number; indisponiveis: number };
  },
): Promise<boolean> {
  const idInChannel = new Map<string, string>();
  for (const p of messagesLocal5) {
    const rowLocal = mapArchivedMessage(p, {
      orgId: imp.organization_id,
      sessionId: imp.channel_session_id,
      contactId: "",
      conversationId,
    });
    if (rowLocal.metadata.media_status !== "pendente" || !p.id) continue;
    for (const c of externalIdCandidates(p)) idInChannel.set(c, p.id);
  }
  if (idInChannel.size === 0) return true;

  const { data, error } = await fetchInBatches(
    [...idInChannel.keys()],
    (batchLocal) =>
      admin
        .from("messages")
        .select("id, external_id, metadata")
        .eq("organization_id", imp.organization_id)
        .in("external_id", batchLocal),
    { bytesPorLote: BYTES_OF_CANDIDATES_BY_QUERY },
  );
  if (error) throw new Error(`messages_consulta_midia: ${messageOfError(error)}`);

  const rows = (data ?? []) as Array<{ id: string; external_id: string; metadata: Record<string, unknown> | null }>;
  let remainedPending = false;
  const countAttempt = async (id: string, meta: Record<string, unknown>) => {
    const attempts = (typeof meta.tentativas_midia === "number" ? meta.tentativas_midia : 0) + 1;
    if (attempts < LIMIT_OF_ATTEMPTS_OF_MEDIA) {
      await updateMessage(admin, imp, id, { metadata: { ...meta, tentativas_midia: attempts } });
      remainedPending = true;
      return { tentativas: attempts, desistiu: false };
    }
    await updateMessage(admin, imp, id, {
      metadata: { ...meta, tentativas_midia: attempts, media_status: "indisponivel" },
    });
    ctl.midias.indisponiveis += 1;
    return { tentativas: attempts, desistiu: true };
  };
  for (const rowLocal2 of rows) {
    const meta = rowLocal2.metadata ?? {};
    if (meta.historico_importado !== "true" || meta.media_status !== "pendente") continue;
    const messageIdInChannel = idInChannel.get(rowLocal2.external_id);
    if (!messageIdInChannel) continue;

    if (ctl.noTeto()) return false;
    ctl.contarChamada();
    let response: { url: string | null; erro: boolean };
    try {
      response = await channelLocal.baixarMidiaDaMensagem(nameInChannelLocal, chatId, messageIdInChannel, {
        tetoMs: MAX_DOWNLOAD_MS,
      });
    } catch (err) {
      const { desistiu: withdrew } = await countAttempt(rowLocal2.id, meta);
      if (!withdrew && !isTimeExhausted(err)) throw err;
      continue;
    }
    const { url, erro: errorLocal2 } = response;

    if (!url) {
      if (errorLocal2) {
        await updateMessage(admin, imp, rowLocal2.id, { metadata: { ...meta, media_status: "indisponivel" } });
        ctl.midias.indisponiveis += 1;
      } else {
        await countAttempt(rowLocal2.id, meta);
      }
      continue;
    }

    await updateMessage(admin, imp, rowLocal2.id, {
      media_url: url,
      metadata: { ...meta, media_status: "solicitada" },
    });
    const { error: errorOfEmit } = await admin.rpc("emit_event" as never, {
      p_event_type: "media.persist_requested",
      p_entity_kind: "message",
      p_entity_id: rowLocal2.id,
      p_payload: { message_id: rowLocal2.id, conversation_id: conversationId },
      p_metadata: { source: "historico_importado" },
      p_organization_id: imp.organization_id,
    } as never);
    if (errorOfEmit) {
      await updateMessage(admin, imp, rowLocal2.id, { media_url: null, metadata: meta });
      throw new Error(`emit_event: ${messageOfError(errorOfEmit)}`);
    }
    ctl.midias.baixadas += 1;
  }
  return !remainedPending;
}

function isTimeExhausted(err: unknown): boolean {
  return err instanceof Error && err.message.startsWith("waha_timeout");
}

async function updateMessage(
  admin: SupabaseClient,
  imp: Import,
  id: string,
  patch: Record<string, unknown>,
): Promise<void> {
  const { error } = await admin
    .from("messages")
    .update(patch as never)
    .eq("id", id)
    .eq("organization_id", imp.organization_id);
  if (error) throw new Error(`messages_update_midia: ${messageOfError(error)}`);
}
