import { beginServiceAtOrigin } from "@/lib/atendimento/origem";
/**
 * Conversa programática p/ automação: acha a conversa aberta do contato na
 * sessão, REABRE a fechada, ou cria uma nova.
 */
import type { SupabaseClient } from "@supabase/supabase-js";

import { ARCHIVED_AT, queryTolerantToMissingArchived } from "@/lib/channels/archived";
import {
  PROVIDERS_DE_MENSAGEM,
  PROVIDERS_DE_TELEFONE,
  type ProviderDeMensagem,
} from "@/lib/channels/capabilities";
import { canalDesativado } from "@/lib/channels/desativado";
import { abrirNegocioDaConversaNova } from "@/lib/leads/entrada-automatica-no-funil";
import { logger } from "@/lib/logger";


/** O que o CHAMADOR sabe sobre o destino e esta porta não pode adivinhar. */
export interface PreferenciaDeSessao {
  /**
   * O destino é um TELEFONE — o número que a pessoa deixou ou o `phone_number`
   * do contato. Só quem resolveu o telefone sabe disso;
   */
  preferirTelefone?: boolean;
}

/** Sessão viva da org: WORKING primeiro; senão qualquer uma não arquivada. */
export interface EscolhaDeSessao {
  /** A sessão escolhida, ou `null` quando nenhuma pode enviar. */
  id: string | null;
  /**
   * Havia canal de MENSAGEM na organização e todos estavam DESLIGADOS pelo
   * operador. `id` e `todosDesligados` são perguntas diferentes:
   */
  todosDesligados: boolean;
}

export async function escolherSessaoParaEnvio(
  supabase: SupabaseClient,
  organizationId: string,
  preferencia: PreferenciaDeSessao = {},
): Promise<EscolhaDeSessao> {
  /** Alguma linha da escada foi pulada por estar desligada? */
  let viuDesligado = false;

  const listar = (
    providers: readonly ProviderDeMensagem[],
    soWorking: boolean,
    ignorarArquivadas: boolean,
  ) => {
    let q = supabase
      .from("channel_sessions")
      // `metadata` vem porque é nele que mora o `disabled`, e o `limit(1)`
      // saiu: o desligado pode ser justamente o PRIMEIRO da ordem, e cortar a
      // lista no banco antes de olhar o metadata é o defeito que esta issue
      // fecha. A escolha continua sendo a mais antiga — só que entre as que
      // podem enviar.
      .select("id, metadata")
      .eq("organization_id", organizationId);
    // Voz não manda texto: escolher a linha de chamada aqui faria a automação
    // "enviar" por um canal sem transporte de mensagem (spec 18).
    q = q.in("provider", [...providers]);
    if (soWorking) q = q.eq("status", "WORKING");
    if (ignorarArquivadas) q = q.is(ARCHIVED_AT, null);
    return q.order("created_at", { ascending: true });
  };
  const tentar = async (
    providers: readonly ProviderDeMensagem[],
    soWorking: boolean,
  ) => {
    const { data } = await queryTolerantToMissingArchived(
      () => listar(providers, soWorking, true),
      () => listar(providers, soWorking, false),
    );
    const linhas = (data as Array<{ id: string; metadata?: unknown }> | null) ?? [];
    const habilitada = linhas.find((linha) => !canalDesativado(linha.metadata));
    if (!habilitada && linhas.length > 0) viuDesligado = true;
    return habilitada?.id ?? null;
  };

  // Sem a preferência a lista tem UMA entrada e os degraus são os mesmos de
  // antes desta issue: WORKING, senão qualquer uma não arquivada.
  const filtros: ReadonlyArray<readonly ProviderDeMensagem[]> = preferencia.preferirTelefone
    ? [PROVIDERS_DE_TELEFONE, PROVIDERS_DE_MENSAGEM]
    : [PROVIDERS_DE_MENSAGEM];

  for (const providers of filtros) {
    for (const soWorking of [true, false]) {
      const id = await tentar(providers, soWorking);
      if (id) return { id, todosDesligados: false };
    }
  }
  return { id: null, todosDesligados: viuDesligado };
}

/** A sessão por onde a automação envia — o id, ou `null` quando nenhuma pode. */
export async function sessaoProntaParaEnvio(
  supabase: SupabaseClient,
  organizationId: string,
  preferencia: PreferenciaDeSessao = {},
): Promise<string | null> {
  return (await escolherSessaoParaEnvio(supabase, organizationId, preferencia)).id;
}

export async function ensureConversation(
  admin: SupabaseClient,
  organizationId: string,
  contactId: string,
  channelSessionId: string,
): Promise<string> {
  const boundary = await beginServiceAtOrigin(admin, organizationId, contactId, channelSessionId);
  const conversationId = boundary.conversation_id;

  /** A CONVERSA QUE NASCE AQUI ENTRA NO FUNIL — SE A ORGANIZAÇÃO LIGOU (#3603). */
  try {
    await abrirNegocioDaConversaNova(admin, { organizationId, contactId, conversationId });
  } catch (erro) {
    logger.error("[start-conversation] entrada no funil não pôde ser aplicada", {
      organizationId,
      contactId,
      conversationId,
      motivo: erro instanceof Error ? erro.message.slice(0, 120) : String(erro).slice(0, 120),
    });
  }

  return conversationId;
}
