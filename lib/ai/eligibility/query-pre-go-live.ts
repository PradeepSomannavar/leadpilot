import type { SupabaseClient } from "@supabase/supabase-js";

import { readTestNumbers, canNumberTest, isPreGoLiveActive } from "./pre-go-live";

export type PreGoLiveDecision =
  | { ativo: false; permite: true; motivo: "fora_do_pre_go_live" }
  | { ativo: true; permite: true; motivo: "numero_de_teste" }
  | { ativo: true; permite: false; motivo: "fora_da_lista_de_teste" };


export async function decideChannelPreGoLiveViaSupabase(
  admin: SupabaseClient,
  input: { organizationId: string; channelSessionId: string; contactPhoneNumber: string },
): Promise<PreGoLiveDecision> {
  const { data, error } = await admin
    .from("channel_sessions")
    .select("metadata")
    .eq("organization_id", input.organizationId)
    .eq("id", input.channelSessionId)
    .maybeSingle();

  if (error) throw new Error(`pre-go-live: reading the channel failed — ${error.message}`);
  if (!data) throw new Error("pre-go-live: channel not found");

  const metadata = (data as { metadata: unknown }).metadata;
  if (!isPreGoLiveActive(metadata)) {
    return { ativo: false, permite: true, motivo: "fora_do_pre_go_live" };
  }
  return canNumberTest(input.contactPhoneNumber, readTestNumbers(metadata))
    ? { ativo: true, permite: true, motivo: "numero_de_teste" }
    : { ativo: true, permite: false, motivo: "fora_da_lista_de_teste" };
}
