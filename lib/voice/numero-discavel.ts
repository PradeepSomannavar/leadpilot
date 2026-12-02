import type { SupabaseClient } from "@supabase/supabase-js";

import {
  CHANNEL_SESSION_REF_COLUMNS,
  PROVIDERS_DE_MENSAGEM,
  getAdapter,
  resolveSessionRef,
  type ChannelAdapter,
  type ChannelProvider,
  type ChannelSessionRef,
} from "@/lib/channels";

export const PRAZO_DA_CONSULTA_MS = 4_000;

export interface NumeroDiscavel {
  digitos: string;
  fonte: "whatsapp" | "cadastro";
}

export async function resolverNumeroDiscavel(
  // eslint-disable-next-line @typescript-eslint/no-explicit-any
  supabase: SupabaseClient<any>,
  organizationId: string,
  phoneLocal: string,
  deps: { adapterDe?: (provider: ChannelProvider) => ChannelAdapter; prazoMs?: number } = {},
): Promise<NumeroDiscavel> {
  const ofRegistration: NumeroDiscavel = { digitos: phoneLocal.replace(/\D/g, ""), fonte: "cadastro" };
  const adapterOf = deps.adapterDe ?? getAdapter;

  const { data } = await supabase
    .from("channel_sessions")
    .select(CHANNEL_SESSION_REF_COLUMNS)
    .eq("organization_id", organizationId)
    .eq("status", "WORKING")
    .is("archived_at", null)
    .in("provider", [...PROVIDERS_DE_MENSAGEM])
    .limit(10);
  const sessions = (data ?? []) as ChannelSessionRef[];
  if (sessions.length === 0) return ofRegistration;

  const search = async (): Promise<string | null> => {
    for (const session of sessions) {
      let adapter: ChannelAdapter;
      try {
        adapter = adapterOf(session.provider);
      } catch {
        continue;
      }
      if (!adapter.resolveRegisteredPhone || !adapter.isConfigured()) continue;
      const sessionRef = resolveSessionRef(session);
      if (!sessionRef) continue;
      const digits = await adapter
        .resolveRegisteredPhone({ organizationId, sessionRef, phone: phoneLocal })
        .catch(() => null);
      if (digits) return digits;
    }
    return null;
  };

  let timer: ReturnType<typeof setTimeout> | undefined;
  const deadline = new Promise<null>((resolve) => {
    timer = setTimeout(() => resolve(null), deps.prazoMs ?? PRAZO_DA_CONSULTA_MS);
  });
  try {
    const digitsLocal = await Promise.race([search(), deadline]);
    return digitsLocal ? { digitos: digitsLocal, fonte: "whatsapp" } : ofRegistration;
  } finally {
    clearTimeout(timer);
  }
}
