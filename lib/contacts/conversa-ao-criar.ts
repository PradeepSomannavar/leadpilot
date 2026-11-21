/** CRIAR CONTATO ABRE CONVERSA? — a regra das portas, num lugar só (#3718). */
import type { SupabaseClient } from "@supabase/supabase-js";

import { ensureConversation, sessaoProntaParaEnvio } from "@/lib/automation/start-conversation";
import { mensagemDoErro } from "@/lib/atendimento/erro-de-canal";
import { logger } from "@/lib/logger";

/** As portas que criam contato, e só elas. */
export type PortaDaCriacao = "manual" | "importacao_csv" | "prospeccao";

/**
 * A REGRA. Uma linha por porta — mudar o comportamento é mudar aqui, e as duas
 * portas passam a obedecer sem que nenhum handler seja tocado.
 */
const ABRE_CONVERSA: Readonly<Record<PortaDaCriacao, boolean>> = {
  manual: true,
  importacao_csv: false,
  prospeccao: false,
};

/** A regra crua, para quem a precisa sem efeito (e para o teste medir). */
export function abreConversaAoCriar(porta: PortaDaCriacao): boolean {
  return ABRE_CONVERSA[porta];
}

export interface ContatoRecemCriado {
  porta: PortaDaCriacao;
  organizationId: string;
  contactId: string;
  /** `contacts.phone_number` como ficou gravado; sem ele a porta não abre. */
  phoneNumber: string | null;
  requestId?: string;
}

/**
 * O que aconteceu, para quem quiser contar (o handler não precisa: a rota não
 * muda de resposta por causa da conversa).
 */
export type DesfechoDaConversa =
  | { aberta: true; conversationId: string }
  | { aberta: false; motivo: "porta_nao_abre" | "sem_telefone" | "sem_sessao" | "falhou" };

/**
 * Abre (ou reabre) a conversa de um contato recém-criado — SE a regra da porta
 * mandar e SE houver por onde. Nunca lança:
 */
export async function abrirConversaDoContatoNovo(
  supabase: SupabaseClient,
  contato: ContatoRecemCriado,
): Promise<DesfechoDaConversa> {
  // A regra primeiro, e ANTES de qualquer leitura: é o que faz a importação de
  // 500 linhas custar zero consulta por este caminho.
  if (!abreConversaAoCriar(contato.porta)) return { aberta: false, motivo: "porta_nao_abre" };
  if (!contato.phoneNumber) return { aberta: false, motivo: "sem_telefone" };

  try {
    // `preferirTelefone` porque o gatilho desta porta é o telefone:
    const sessionId = await sessaoProntaParaEnvio(supabase, contato.organizationId, {
      preferirTelefone: true,
    });
    if (!sessionId) return { aberta: false, motivo: "sem_sessao" };
    const conversationId = await ensureConversation(
      supabase,
      contato.organizationId,
      contato.contactId,
      sessionId,
    );
    return { aberta: true, conversationId };
  } catch (erro) {
    // Sem telefone no contexto: o logger da casa não grava número (LGPD).
    logger.warn("contato criado: a conversa não abriu (o contato já está gravado)", {
      porta: contato.porta,
      organization_id: contato.organizationId,
      contact_id: contato.contactId,
      request_id: contato.requestId,
      detail: mensagemDoErro(erro),
    });
    return { aberta: false, motivo: "falhou" };
  }
}
