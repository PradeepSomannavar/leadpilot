import type { SupabaseClient } from "@supabase/supabase-js";

import { nomeDoCanal } from "@/lib/channels/estado";
import { lerModoDeAcessoDaIa, lerNumerosDeTeste } from "@/lib/ai/elegibilidade/pre-go-live";
import type { AcessoDaAiDoCanal } from "@/lib/ai/elegibilidade/aviso-do-modo-de-teste";

import { ARCHIVED_AT, queryTolerantToMissingArchived } from "./archived";
import { PROVIDERS_DE_MENSAGEM, capabilitiesOf, transportaMensagem } from "./capabilities";
import type { ProviderDeMensagem } from "./types";

export interface SelectableChannel {
  id: string;
  display_name: string;
  status: string;
  phone_number: string | null;
  aceitaMensagemLivre: boolean;
  reportaConversao: boolean;
  enviaNotaDeVoz: boolean;
  acessoDaAi: AcessoDaAiDoCanal;
}

const COLUMNS = "id, display_name, status, phone_number, waha_session_name, provider, metadata";

interface RowChannel {
  id: string;
  display_name: string | null;
  status: string;
  phone_number: string | null;
  waha_session_name: string | null;
  provider: string | null;
  metadata: Record<string, unknown> | null;
}

function acceptsMessageFree(provider: string | null): boolean {
  if (!transportaMensagem(provider)) return false;
  try {
    return capabilitiesOf(provider as ProviderDeMensagem).freeformOutsideWindow;
  } catch {
    return false;
  }
}

function reportsConversion(provider: string | null): boolean {
  if (!transportaMensagem(provider)) return false;
  try {
    return capabilitiesOf(provider as ProviderDeMensagem).reportaConversao;
  } catch {
    return false;
  }
}

function sendsNoteOfVoice(provider: string | null): boolean {
  if (!transportaMensagem(provider)) return false;
  try {
    return capabilitiesOf(provider as ProviderDeMensagem).voiceNote !== "none";
  } catch {
    return false;
  }
}

export async function listSelectableChannels(
  db: SupabaseClient,
  organizationId: string,
): Promise<SelectableChannel[]> {
  const base = () =>
    db
      .from("channel_sessions")
      .select(COLUMNS)
      .eq("organization_id", organizationId)
      .in("provider", [...PROVIDERS_DE_MENSAGEM]);

  const { data, error } = await queryTolerantToMissingArchived(
    () => base().is(ARCHIVED_AT, null).order("created_at", { ascending: true }),
    () => base().order("created_at", { ascending: true }),
  );
  if (error) throw new Error(`channel_sessions_list_failed: ${error.message ?? "unknown"}`);

  return ((data ?? []) as RowChannel[]).map((c) => ({
    id: c.id,
    display_name: nomeDoCanal(c),
    status: c.status,
    phone_number: c.phone_number ?? null,
    aceitaMensagemLivre: acceptsMessageFree(c.provider),
    reportaConversao: reportsConversion(c.provider),
    enviaNotaDeVoz: sendsNoteOfVoice(c.provider),
    acessoDaAi: {
      mode: lerModoDeAcessoDaIa(c.metadata),
      testNumbersCount: lerNumerosDeTeste(c.metadata).length,
    },
  }));
}
