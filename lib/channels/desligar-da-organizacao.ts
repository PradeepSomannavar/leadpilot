import type { SupabaseClient } from "@supabase/supabase-js";

import { CHANNEL_PROVIDER_WAHA } from "@/lib/channels/capabilities";
import { undoNumberWebhook } from "@/lib/channels/meta/webhook-override";
import { getWahaClient } from "@/lib/waha/client";
import { decryptWebhookSecret } from "@/lib/webhooks/secrets";

export type DisconnectOutcome = "ok" | "falhou" | "nao_se_aplica";

export interface DisconnectedChannel {
  id: string;
  provedor: string;
  desfecho: DisconnectOutcome;
  motivo?: string;
}

export interface TombstonedChannel {
  id: string;
  provider: string;
  waha_session_name: string | null;
  meta_phone_number_id: string | null;
  wacalls_session_id: string | null;
  archived_at: string | null;
}

interface RowOfChannel extends TombstonedChannel {
  meta_token_encrypted: string | null;
}

function sessionOfVoiceOf(row: TombstonedChannel): string | null {
  return row.provider === "wacalls" && !row.archived_at && row.wacalls_session_id
    ? row.wacalls_session_id
    : null;
}

export interface InventoriedChannel {
  id: string;
  provider: string;
  wahaSessionName: string | null;
  meta: { phoneNumberId: string; token: string | null; motivo?: string } | null;
}

export interface ChannelInventory {
  canais: InventoriedChannel[];
  sessaoDeVoz: string | null;
}

function messageOf(err: unknown): string {
  return err instanceof Error ? err.message : String(err);
}

export async function inventoryOrganizationChannels(
  admin: SupabaseClient,
  orgId: string,
): Promise<ChannelInventory> {
  const { data, error } = await admin
    .from("channel_sessions")
    .select(
      "id, provider, waha_session_name, meta_phone_number_id, meta_token_encrypted, wacalls_session_id, archived_at",
    )
    .eq("organization_id", orgId);
  if (error) throw new Error(`inventariar_canais: ${error.message}`);

  const channels: InventoriedChannel[] = [];
  let sessionOfVoice: string | null = null;
  for (const rowLocal of (data ?? []) as RowOfChannel[]) {
    sessionOfVoice = sessionOfVoiceOf(rowLocal) ?? sessionOfVoice;
    let meta: InventoriedChannel["meta"] = null;
    if (rowLocal.provider !== CHANNEL_PROVIDER_WAHA && rowLocal.meta_token_encrypted && rowLocal.meta_phone_number_id) {
      try {
        const token = await decryptWebhookSecret(admin, rowLocal.meta_token_encrypted);
        meta = token
          ? { phoneNumberId: rowLocal.meta_phone_number_id, token }
          : { phoneNumberId: rowLocal.meta_phone_number_id, token: null, motivo: "credencial_ilegivel" };
      } catch (err) {
        meta = { phoneNumberId: rowLocal.meta_phone_number_id, token: null, motivo: messageOf(err) };
      }
    }
    channels.push({ id: rowLocal.id, provider: rowLocal.provider, wahaSessionName: rowLocal.waha_session_name, meta });
  }
  return { canais: channels, sessaoDeVoz: sessionOfVoice };
}

export function tombstoneInventory(rows: TombstonedChannel[]): ChannelInventory {
  let sessionOfVoiceLocal: string | null = null;
  const channelsLocal = rows.map((rowLocal2): InventoriedChannel => {
    sessionOfVoiceLocal = sessionOfVoiceOf(rowLocal2) ?? sessionOfVoiceLocal;
    return {
      id: rowLocal2.id,
      provider: rowLocal2.provider,
      wahaSessionName: rowLocal2.waha_session_name,
      meta:
        rowLocal2.provider !== CHANNEL_PROVIDER_WAHA && rowLocal2.meta_phone_number_id
          ? { phoneNumberId: rowLocal2.meta_phone_number_id, token: null, motivo: "credencial_perdida_na_interrupcao" }
          : null,
    };
  });
  return { canais: channelsLocal, sessaoDeVoz: sessionOfVoiceLocal };
}

export async function disconnectInventoriedChannels(
  inventory: ChannelInventory,
): Promise<DisconnectedChannel[]> {
  const waha = getWahaClient();
  const output: DisconnectedChannel[] = [];
  for (const channel of inventory.canais) {
    try {
      if (channel.provider === CHANNEL_PROVIDER_WAHA) {
        if (!waha || !channel.wahaSessionName) {
          output.push({ id: channel.id, provedor: channel.provider, desfecho: "nao_se_aplica" });
          continue;
        }
        await waha.logoutSession(channel.wahaSessionName);
        await waha.deleteSession(channel.wahaSessionName);
        output.push({ id: channel.id, provedor: channel.provider, desfecho: "ok" });
      } else if (channel.meta) {
        if (!channel.meta.token) {
          output.push({
            id: channel.id,
            provedor: channel.provider,
            desfecho: "falhou",
            motivo: channel.meta.motivo ?? "credencial_ilegivel",
          });
          continue;
        }
        const outcome = await undoNumberWebhook({
          phoneNumberId: channel.meta.phoneNumberId,
          token: channel.meta.token,
        });
        output.push({
          id: channel.id,
          provedor: channel.provider,
          desfecho: outcome.ok ? "ok" : "falhou",
          ...(outcome.ok
            ? {}
            : { motivo: String(outcome.motivo ?? outcome.etapa ?? "recusado") }),
        });
      } else {
        output.push({ id: channel.id, provedor: channel.provider, desfecho: "nao_se_aplica" });
      }
    } catch (err) {
      output.push({
        id: channel.id,
        provedor: channel.provider,
        desfecho: "falhou",
        motivo: messageOf(err),
      });
    }
  }
  return output;
}
