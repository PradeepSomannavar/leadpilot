import type { SupabaseClient } from "@supabase/supabase-js";

import { channelName } from "@/lib/channels/estado";
import { lerModoDeAcessoDaIa, lerNumerosDeTeste } from "@/lib/ai/elegibilidade/pre-go-live";
import type { AcessoDaAiDoCanal } from "@/lib/ai/elegibilidade/aviso-do-modo-de-teste";

import { ARCHIVED_AT, queryTolerantToMissingArchived } from "./archived";
import { MESSAGE_PROVIDERS, capabilitiesOf, carriesMessages } from "./capabilities";
import type { MessageProvider } from "./types";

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
  if (!carriesMessages(provider)) return false;
  try {
    return capabilitiesOf(provider as MessageProvider).freeformOutsideWindow;
  } catch {
    return false;
  }
}

function reportsConversion(provider: string | null): boolean {
  if (!carriesMessages(provider)) return false;
  try {
    return capabilitiesOf(provider as MessageProvider).reportaConversao;
  } catch {
    return false;
  }
}

function sendsNoteOfVoice(provider: string | null): boolean {
  if (!carriesMessages(provider)) return false;
  try {
    return capabilitiesOf(provider as MessageProvider).voiceNote !== "none";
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
      .in("provider", [...MESSAGE_PROVIDERS]);

  const { data, error } = await queryTolerantToMissingArchived(
    () => base().is(ARCHIVED_AT, null).order("created_at", { ascending: true }),
    () => base().order("created_at", { ascending: true }),
  );
  if (error) throw new Error(`channel_sessions_list_failed: ${error.message ?? "unknown"}`);

  return ((data ?? []) as RowChannel[]).map((c) => ({
    id: c.id,
    display_name: channelName(c),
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
