
import type { SupabaseClient } from "@supabase/supabase-js";

import { knobsDoCanal } from "@/lib/automation/janela-do-canal";
import { logger } from "@/lib/logger";

import { dayStartInTz, warmupCapFor } from "./engine";


export interface EstadoDoPacing {

  lastSentAt: Date | null;

  sentToday: number;

  numberActivatedAt: Date | null;
}

export type DecisaoDeEspacamento =
  | { liberado: true }
  | { liberado: false; motivo: "espacamento" | "teto_diario"; liberaEm: Date };


export async function lerEstadoDoPacing(
  admin: SupabaseClient,
  organizationId: string,
  channelSessionId: string,
  input: { agora: Date; timezone: string },
): Promise<EstadoDoPacing> {
  const dayStart = dayStartInTz(input.agora, input.timezone);

  const lastValue = await admin
    .from("pacing_ledger")
    .select("sent_at")
    .eq("organization_id", organizationId)
    .eq("channel_session_id", channelSessionId)
    .order("sent_at", { ascending: false })
    .limit(1)
    .maybeSingle();

  const fromDay = await admin
    .from("pacing_ledger")
    .select("id", { count: "exact", head: true })
    .eq("organization_id", organizationId)
    .eq("channel_session_id", channelSessionId)
    .eq("resposta", false)
    .gte("sent_at", dayStart.toISOString());

  const knobs = await admin
    .from("channel_knobs")
    .select("number_activated_at")
    .eq("organization_id", organizationId)
    .eq("channel_session_id", channelSessionId)
    .maybeSingle();



  for (const [which, error] of [
    ["ultimo envio", lastValue.error],
    ["day's count", fromDay.error],
    ["number knobs", knobs.error],
  ] as const) {
    if (error) {
      logger.warn("[pacing] leitura do ledger falhou — seguindo com o que foi lido", {
        organizationId,
        channelSessionId,
        qual: which,
        causa: error.message,
      });
    }
  }

  const sentAt = (lastValue.data as { sent_at?: string } | null)?.sent_at ?? null;
  const enabled = (knobs.data as { number_activated_at?: string | null } | null)
    ?.number_activated_at;

  return {
    lastSentAt: sentAt ? new Date(sentAt) : null,
    sentToday: fromDay.count ?? 0,
    numberActivatedAt: enabled ? new Date(enabled) : null,
  };
}


export async function registrarEnvioNoLedger(
  admin: SupabaseClient,
  organizationId: string,
  channelSessionId: string,
  when: Date = new Date(),
): Promise<void> {
  const { error } = await admin.from("pacing_ledger").insert({
    organization_id: organizationId,
    channel_session_id: channelSessionId,
    sent_at: when.toISOString(),
  });
  if (error) {
    logger.warn("[pacing] envio não contabilizado no ledger", {
      organizationId,
      channelSessionId,
      causa: error.message,
    });
  }
}


export function decidirEspacamento(input: {
  agora: Date;
  estado: EstadoDoPacing;
  throttleMs: number;
  jitterMaxMs: number;
  timezone: string;
  warmupDailyCaps: Parameters<typeof warmupCapFor>[1];

  crmDailyLimit: number | null;
  rng?: () => number;
}): DecisaoDeEspacamento {
  const { agora: now, estado: state } = input;
  const rng = input.rng ?? Math.random;



  const ageDays = state.numberActivatedAt
    ? Math.max(0, (now.getTime() - state.numberActivatedAt.getTime()) / 86_400_000)
    : 0;
  const warmupCap = warmupCapFor(ageDays, input.warmupDailyCaps);
  const caps = [warmupCap, input.crmDailyLimit].filter(
    (c): c is number => typeof c === "number" && Number.isFinite(c),
  );
  const cap = caps.length > 0 ? Math.min(...caps) : null;

  if (cap !== null && state.sentToday >= cap) {


    const tomorrow = dayStartInTz(new Date(now.getTime() + 86_400_000), input.timezone);
    return { liberado: false, motivo: "teto_diario", liberaEm: tomorrow };
  }

  if (state.lastSentAt) {


    const wait = input.throttleMs + Math.floor(rng() * Math.max(0, input.jitterMaxMs));
    const releaseAt = new Date(state.lastSentAt.getTime() + wait);
    if (releaseAt.getTime() > now.getTime()) {
      return { liberado: false, motivo: "espacamento", liberaEm: releaseAt };
    }
  }

  return { liberado: true };
}


export async function criarPacingDoCanal(admin: SupabaseClient) {
  return {
    async decide(organizationId: string, channelSessionId: string, now: Date) {
      const knobs = await knobsDoCanal(admin, organizationId, channelSessionId);
      const state = await lerEstadoDoPacing(admin, organizationId, channelSessionId, {
        agora: now,
        timezone: knobs.timezone,
      });
      const { data } = await admin
        .from("channel_sessions")
        .select("daily_message_limit")
        .eq("organization_id", organizationId)
        .eq("id", channelSessionId)
        .maybeSingle();
      return decidirEspacamento({
        agora: now,
        estado: state,
        throttleMs: knobs.throttleMs,
        jitterMaxMs: knobs.jitterMaxMs,
        timezone: knobs.timezone,
        warmupDailyCaps: knobs.warmupDailyCaps,
        crmDailyLimit:
          (data as { daily_message_limit?: number | null } | null)?.daily_message_limit ?? null,
      });
    },
    async registraEnvio(organizationId: string, channelSessionId: string, when: Date) {
      await registrarEnvioNoLedger(admin, organizationId, channelSessionId, when);
    },
  };
}
