import { beginServiceAtOrigin } from "@/lib/atendimento/origem";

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



export interface PreferenciaDeSessao {

  preferirTelefone?: boolean;
}


export interface EscolhaDeSessao {

  id: string | null;

  todosDesligados: boolean;
}

export async function escolherSessaoParaEnvio(
  supabase: SupabaseClient,
  organizationId: string,
  preference: PreferenciaDeSessao = {},
): Promise<EscolhaDeSessao> {

  let sawOff = false;

  const list = (
    providers: readonly ProviderDeMensagem[],
    onlyWorking: boolean,
    ignoreArchived: boolean,
  ) => {
    let q = supabase
      .from("channel_sessions")





      .select("id, metadata")
      .eq("organization_id", organizationId);


    q = q.in("provider", [...providers]);
    if (onlyWorking) q = q.eq("status", "WORKING");
    if (ignoreArchived) q = q.is(ARCHIVED_AT, null);
    return q.order("created_at", { ascending: true });
  };
  const attemptOperation = async (
    providers: readonly ProviderDeMensagem[],
    onlyWorking: boolean,
  ) => {
    const { data } = await queryTolerantToMissingArchived(
      () => list(providers, onlyWorking, true),
      () => list(providers, onlyWorking, false),
    );
    const rows = (data as Array<{ id: string; metadata?: unknown }> | null) ?? [];
    const enabled = rows.find((row) => !canalDesativado(row.metadata));
    if (!enabled && rows.length > 0) sawOff = true;
    return enabled?.id ?? null;
  };



  const filters: ReadonlyArray<readonly ProviderDeMensagem[]> = preference.preferirTelefone
    ? [PROVIDERS_DE_TELEFONE, PROVIDERS_DE_MENSAGEM]
    : [PROVIDERS_DE_MENSAGEM];

  for (const providers of filters) {
    for (const onlyWorking of [true, false]) {
      const id = await attemptOperation(providers, onlyWorking);
      if (id) return { id, todosDesligados: false };
    }
  }
  return { id: null, todosDesligados: sawOff };
}


export async function sessaoProntaParaEnvio(
  supabase: SupabaseClient,
  organizationId: string,
  preference: PreferenciaDeSessao = {},
): Promise<string | null> {
  return (await escolherSessaoParaEnvio(supabase, organizationId, preference)).id;
}

export async function ensureConversation(
  admin: SupabaseClient,
  organizationId: string,
  contactId: string,
  channelSessionId: string,
): Promise<string> {
  const boundary = await beginServiceAtOrigin(admin, organizationId, contactId, channelSessionId);
  const conversationId = boundary.conversation_id;


  try {
    await abrirNegocioDaConversaNova(admin, { organizationId, contactId, conversationId });
  } catch (error) {
    logger.error("[start-conversation] entrada no funil não pôde ser aplicada", {
      organizationId,
      contactId,
      conversationId,
      motivo: error instanceof Error ? error.message.slice(0, 120) : String(error).slice(0, 120),
    });
  }

  return conversationId;
}
