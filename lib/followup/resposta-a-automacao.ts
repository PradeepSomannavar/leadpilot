/** RESPOSTA A MENSAGEM AUTOMÁTICA NÃO É LEAD FRIO — issue #3720. */
import type { SupabaseClient } from "@supabase/supabase-js";

/**
 * Quanto tempo depois da mensagem automática a resposta ainda conta como
 * resposta a ELA. 48 h:
 */
export const JANELA_DA_RESPOSTA_A_AUTOMACAO_MS = 48 * 3_600_000;

/** O silencioso candidato: o inbound que o gatilho leu como silêncio e onde ele chegou. */
export interface CandidatoDoSilencio {
  contactId: string;
  conversationId: string;
  /** `sent_at` do inbound mais recente do contato — o mesmo instante que o silêncio mediu. */
  inboundAt: string;
}

/** Membro do `in(...)`: a lista viaja na URL do PostgREST, que tem fim. */
const LOTE_DE_CONVERSAS = 100;
/** Teto de linhas por resposta do PostgREST (`max-rows`); páginas maiores voltam cortadas em silêncio. */
const PAGINA_DE_MENSAGENS = 1000;
const DIA_MS = 86_400_000;

interface FatoDaConversa {
  contactId: string;
  inboundMs: number;
  /** `sent_at` do último outbound ANTERIOR à resposta; ausente = não houve outbound antes dela. */
  ultimoOutboundMs?: number;
  ultimoOutboundVia?: string | null;
  /** Algum inbound ENTRE a automação e a resposta disse alguma coisa (letra, dígito ou envio que não é texto). */
  temInboundComConteudo?: boolean;
}

/**
 * O que NÃO é conteúdo, na regra do caminho 1 da #3720: a letra e o dígito são o
 * teste positivo.
 */
const CONTEUDO_NO_CORPO = /[\p{L}\p{N}]/u;

/** A linha inbound do cliente "tem conteúdo"? (issue #3720, caminho 1) */
function inboundTemConteudo(linha: { type: string | null; body: string | null }): boolean {
  if (linha.type === "reaction") return false;
  if (linha.type !== null && linha.type !== "text") return true;
  return CONTEUDO_NO_CORPO.test(linha.body ?? "");
}

/** Os contatos que só responderam a uma mensagem automática nossa. */
export async function contatosQueSoResponderamAAutomacao(
  admin: SupabaseClient,
  orgId: string,
  candidatos: CandidatoDoSilencio[],
): Promise<Set<string>> {
  const porConversa = new Map<string, FatoDaConversa>();
  for (const candidato of candidatos) {
    const inboundMs = Date.parse(candidato.inboundAt);
    if (!Number.isFinite(inboundMs)) continue;
    const anterior = porConversa.get(candidato.conversationId);
    if (!anterior || inboundMs > anterior.inboundMs) {
      porConversa.set(candidato.conversationId, { contactId: candidato.contactId, inboundMs });
    }
  }
  if (porConversa.size === 0) return new Set();

  // Baldes de UM dia: cada consulta cobre no máximo 72 h (o dia do inbound mais
  // as 48 h anteriores), por mais espalhados que os candidatos estejam.
  const baldes = new Map<number, string[]>();
  for (const [conversationId, fato] of porConversa) {
    const balde = Math.floor(fato.inboundMs / DIA_MS);
    const lista = baldes.get(balde) ?? [];
    lista.push(conversationId);
    baldes.set(balde, lista);
  }

  const excluidos = new Set<string>();
  for (const [balde, conversas] of baldes) {
    const desdeIso = new Date(balde * DIA_MS - JANELA_DA_RESPOSTA_A_AUTOMACAO_MS).toISOString();
    const ateIso = new Date(balde * DIA_MS + DIA_MS).toISOString();
    for (let i = 0; i < conversas.length; i += LOTE_DE_CONVERSAS) {
      const lote = conversas.slice(i, i + LOTE_DE_CONVERSAS);
      for (let de = 0; ; de += PAGINA_DE_MENSAGENS) {
        const { data, error } = await admin
          .from("messages")
          .select("conversation_id, sent_via, sent_at")
          .eq("organization_id", orgId)
          .eq("direction", "outbound")
          .in("conversation_id", lote)
          .gte("sent_at", desdeIso)
          .lte("sent_at", ateIso)
          // DESC: a PRIMEIRA linha de cada conversa que não seja posterior à
          // resposta é, por construção, a mensagem imediatamente respondida.
          .order("sent_at", { ascending: false })
          .range(de, de + PAGINA_DE_MENSAGENS - 1);
        if (error) throw new Error(`resposta_a_automacao_query_failed: ${error.message}`);

        const linhas = (data ?? []) as Array<{
          conversation_id: string;
          sent_via: string | null;
          sent_at: string;
        }>;
        for (const linha of linhas) {
          const fato = porConversa.get(linha.conversation_id);
          if (!fato) continue;
          const sentMs = Date.parse(linha.sent_at);
          if (!Number.isFinite(sentMs) || sentMs > fato.inboundMs) continue; // saiu DEPOIS da resposta
          // O MAIOR `sent_at` anterior à resposta, não o da primeira linha da …
          if (fato.ultimoOutboundMs !== undefined && sentMs <= fato.ultimoOutboundMs) continue;
          fato.ultimoOutboundMs = sentMs;
          fato.ultimoOutboundVia = linha.sent_via;
        }
        if (linhas.length < PAGINA_DE_MENSAGENS) break;
      }
    }
  }

  // Só as conversas que JÁ passaram pelo corte de ordem/janela são consultadas
  // de novo:
  const candidatosAoCorte = new Map<string, FatoDaConversa>();
  for (const [conversationId, fato] of porConversa) {
    if (fato.ultimoOutboundMs === undefined) continue;
    if (fato.ultimoOutboundVia !== "automation") continue;
    if (fato.inboundMs - fato.ultimoOutboundMs > JANELA_DA_RESPOSTA_A_AUTOMACAO_MS) continue;
    candidatosAoCorte.set(conversationId, fato);
  }

  if (candidatosAoCorte.size > 0) {
    // Mesmo balde de UM dia da fase 1: a janela [automação, resposta] cabe
    // sempre dentro de `[dia do inbound − 48 h, dia do inbound + 24 h]`, porque …
    const baldesDoConteudo = new Map<number, string[]>();
    for (const [conversationId, fato] of candidatosAoCorte) {
      const balde = Math.floor(fato.inboundMs / DIA_MS);
      const lista = baldesDoConteudo.get(balde) ?? [];
      lista.push(conversationId);
      baldesDoConteudo.set(balde, lista);
    }

    for (const [balde, conversas] of baldesDoConteudo) {
      const desdeIso = new Date(balde * DIA_MS - JANELA_DA_RESPOSTA_A_AUTOMACAO_MS).toISOString();
      const ateIso = new Date(balde * DIA_MS + DIA_MS).toISOString();
      for (let i = 0; i < conversas.length; i += LOTE_DE_CONVERSAS) {
        const lote = conversas.slice(i, i + LOTE_DE_CONVERSAS);
        for (let de = 0; ; de += PAGINA_DE_MENSAGENS) {
          const { data, error } = await admin
            .from("messages")
            .select("conversation_id, type, body, sent_at")
            .eq("organization_id", orgId)
            .eq("direction", "inbound")
            .in("conversation_id", lote)
            .gte("sent_at", desdeIso)
            .lte("sent_at", ateIso)
            .order("sent_at", { ascending: false })
            .range(de, de + PAGINA_DE_MENSAGENS - 1);
          if (error) throw new Error(`resposta_a_automacao_conteudo_query_failed: ${error.message}`);

          const linhas = (data ?? []) as Array<{
            conversation_id: string;
            type: string | null;
            body: string | null;
            sent_at: string;
          }>;
          for (const linha of linhas) {
            const fato = candidatosAoCorte.get(linha.conversation_id);
            if (!fato || fato.ultimoOutboundMs === undefined) continue;
            const sentMs = Date.parse(linha.sent_at);
            if (!Number.isFinite(sentMs)) continue;
            // O PERÍODO: da automação até a resposta. Antes da automação é
            // conversa antiga (o cliente já tinha falado, e é justamente o que …
            if (sentMs < fato.ultimoOutboundMs) continue;
            if (sentMs > fato.inboundMs) continue;
            if (inboundTemConteudo(linha)) fato.temInboundComConteudo = true;
          }
          if (linhas.length < PAGINA_DE_MENSAGENS) break;
        }
      }
    }
  }

  for (const fato of candidatosAoCorte.values()) {
    // Uma letra ou um dígito no período e ele é um lead de verdade: o fluxo de
    // silêncio volta a valer (é a "retomada" pedida na issue).
    if (fato.temInboundComConteudo) continue;
    excluidos.add(fato.contactId);
  }
  return excluidos;
}