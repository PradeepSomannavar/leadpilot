
import type { SupabaseClient } from "@supabase/supabase-js";


export const JANELA_DA_RESPOSTA_A_AUTOMACAO_MS = 48 * 3_600_000;


export interface CandidatoDoSilencio {
  contactId: string;
  conversationId: string;

  inboundAt: string;
}


const BATCH_OF_CONVERSATIONS = 100;

const MESSAGES_PAGE = 1000;
const DAY_MS = 86_400_000;

interface ConversationFact {
  contactId: string;
  inboundMs: number;

  ultimoOutboundMs?: number;
  ultimoOutboundVia?: string | null;

  temInboundComConteudo?: boolean;
}


const CONTENT_IN_BODY = /[\p{L}\p{N}]/u;


function inboundHasContent(row: { type: string | null; body: string | null }): boolean {
  if (row.type === "reaction") return false;
  if (row.type !== null && row.type !== "text") return true;
  return CONTENT_IN_BODY.test(row.body ?? "");
}


export async function contatosQueSoResponderamAAutomacao(
  admin: SupabaseClient,
  orgId: string,
  candidates: CandidatoDoSilencio[],
): Promise<Set<string>> {
  const byConversation = new Map<string, ConversationFact>();
  for (const candidate of candidates) {
    const inboundMs = Date.parse(candidate.inboundAt);
    if (!Number.isFinite(inboundMs)) continue;
    const previous = byConversation.get(candidate.conversationId);
    if (!previous || inboundMs > previous.inboundMs) {
      byConversation.set(candidate.conversationId, { contactId: candidate.contactId, inboundMs });
    }
  }
  if (byConversation.size === 0) return new Set();



  const buckets = new Map<number, string[]>();
  for (const [conversationId, fact] of byConversation) {
    const bucket = Math.floor(fact.inboundMs / DAY_MS);
    const list = buckets.get(bucket) ?? [];
    list.push(conversationId);
    buckets.set(bucket, list);
  }

  const excluded = new Set<string>();
  for (const [bucketLocal, conversations] of buckets) {
    const sinceIso = new Date(bucketLocal * DAY_MS - JANELA_DA_RESPOSTA_A_AUTOMACAO_MS).toISOString();
    const untilIso = new Date(bucketLocal * DAY_MS + DAY_MS).toISOString();
    for (let i = 0; i < conversations.length; i += BATCH_OF_CONVERSATIONS) {
      const batch = conversations.slice(i, i + BATCH_OF_CONVERSATIONS);
      for (let of = 0; ; of += MESSAGES_PAGE) {
        const { data, error } = await admin
          .from("messages")
          .select("conversation_id, sent_via, sent_at")
          .eq("organization_id", orgId)
          .eq("direction", "outbound")
          .in("conversation_id", batch)
          .gte("sent_at", sinceIso)
          .lte("sent_at", untilIso)
          // DESC: a PRIMEIRA linha de cada conversa que não seja posterior à
          // resposta é, por construção, a mensagem imediatamente respondida.
          .order("sent_at", { ascending: false })
          .range(of, of + MESSAGES_PAGE - 1);
        if (error) throw new Error(`resposta_a_automacao_query_failed: ${error.message}`);

        const rows = (data ?? []) as Array<{
          conversation_id: string;
          sent_via: string | null;
          sent_at: string;
        }>;
        for (const rowLocal of rows) {
          const factLocal = byConversation.get(rowLocal.conversation_id);
          if (!factLocal) continue;
          const sentMs = Date.parse(rowLocal.sent_at);
          if (!Number.isFinite(sentMs) || sentMs > factLocal.inboundMs) continue;

          if (factLocal.ultimoOutboundMs !== undefined && sentMs <= factLocal.ultimoOutboundMs) continue;
          factLocal.ultimoOutboundMs = sentMs;
          factLocal.ultimoOutboundVia = rowLocal.sent_via;
        }
        if (rows.length < MESSAGES_PAGE) break;
      }
    }
  }



  const candidatesToCut = new Map<string, ConversationFact>();
  for (const [conversationId, factLocal2] of byConversation) {
    if (factLocal2.ultimoOutboundMs === undefined) continue;
    if (factLocal2.ultimoOutboundVia !== "automation") continue;
    if (factLocal2.inboundMs - factLocal2.ultimoOutboundMs > JANELA_DA_RESPOSTA_A_AUTOMACAO_MS) continue;
    candidatesToCut.set(conversationId, factLocal2);
  }

  if (candidatesToCut.size > 0) {


    const bucketsOfContent = new Map<number, string[]>();
    for (const [conversationId, factLocal3] of candidatesToCut) {
      const bucketLocal2 = Math.floor(factLocal3.inboundMs / DAY_MS);
      const listLocal = bucketsOfContent.get(bucketLocal2) ?? [];
      listLocal.push(conversationId);
      bucketsOfContent.set(bucketLocal2, listLocal);
    }

    for (const [bucketLocal3, conversationsLocal] of bucketsOfContent) {
      const sinceIsoLocal = new Date(bucketLocal3 * DAY_MS - JANELA_DA_RESPOSTA_A_AUTOMACAO_MS).toISOString();
      const untilIsoLocal = new Date(bucketLocal3 * DAY_MS + DAY_MS).toISOString();
      for (let i = 0; i < conversationsLocal.length; i += BATCH_OF_CONVERSATIONS) {
        const batchLocal = conversationsLocal.slice(i, i + BATCH_OF_CONVERSATIONS);
        for (let ofLocal = 0; ; ofLocal += MESSAGES_PAGE) {
          const { data, error } = await admin
            .from("messages")
            .select("conversation_id, type, body, sent_at")
            .eq("organization_id", orgId)
            .eq("direction", "inbound")
            .in("conversation_id", batchLocal)
            .gte("sent_at", sinceIsoLocal)
            .lte("sent_at", untilIsoLocal)
            .order("sent_at", { ascending: false })
            .range(ofLocal, ofLocal + MESSAGES_PAGE - 1);
          if (error) throw new Error(`resposta_a_automacao_conteudo_query_failed: ${error.message}`);

          const rowsLocal = (data ?? []) as Array<{
            conversation_id: string;
            type: string | null;
            body: string | null;
            sent_at: string;
          }>;
          for (const rowLocal2 of rowsLocal) {
            const factLocal4 = candidatesToCut.get(rowLocal2.conversation_id);
            if (!factLocal4 || factLocal4.ultimoOutboundMs === undefined) continue;
            const sentMs = Date.parse(rowLocal2.sent_at);
            if (!Number.isFinite(sentMs)) continue;


            if (sentMs < factLocal4.ultimoOutboundMs) continue;
            if (sentMs > factLocal4.inboundMs) continue;
            if (inboundHasContent(rowLocal2)) factLocal4.temInboundComConteudo = true;
          }
          if (rowsLocal.length < MESSAGES_PAGE) break;
        }
      }
    }
  }

  for (const factLocal5 of candidatesToCut.values()) {


    if (factLocal5.temInboundComConteudo) continue;
    excluded.add(factLocal5.contactId);
  }
  return excluded;
}
