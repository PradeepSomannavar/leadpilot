
import type { SupabaseClient } from "@supabase/supabase-js";

import { PACING_DEFAULTS, type PacingKnobs } from "@/lib/agent-engine/pacing/defaults";
import {
  janelaDeEnvioAberta,
  proximaAberturaDaJanela,
} from "@/lib/agent-engine/pacing/engine";
import { fusoDaJanela, parseDiasDaProspeccao, parseWarmupCaps } from "@/lib/agent-engine/pacing/store";
import { logger } from "@/lib/logger";

interface KnobRow {
  throttle_ms: number | null;
  jitter_max_ms: number | null;
  window_start_hour: number | null;
  window_end_hour: number | null;
  allow_sunday: boolean | null;

  prospeccao_dias: unknown;
  timezone: string | null;
  warmup_daily_caps: unknown;
}


export async function channelKnobs(
  admin: SupabaseClient,
  organizationId: string,
  channelSessionId: string,
): Promise<PacingKnobs> {
  const [{ data, error }, { data: org }] = await Promise.all([
    admin
      .from("channel_knobs")
      .select(
        "throttle_ms, jitter_max_ms, window_start_hour, window_end_hour, allow_sunday, prospeccao_dias, timezone, warmup_daily_caps",
      )
      .eq("organization_id", organizationId)
      .eq("channel_session_id", channelSessionId)
      .maybeSingle(),


    admin.from("organizations").select("timezone").eq("id", organizationId).maybeSingle(),
  ]);
  const organizationTimezone = (org as { timezone?: string | null } | null)?.timezone;



  if (error) {
    logger.warn("[automation.janela] não foi possível ler os knobs do número — usando os padrões", {
      organizationId,
      channelSessionId,
      causa: error.message,
    });
    return { ...PACING_DEFAULTS, timezone: fusoDaJanela(null, organizationTimezone) };
  }
  const row = data as KnobRow | null;
  if (!row) return { ...PACING_DEFAULTS, timezone: fusoDaJanela(null, organizationTimezone) };

  const caps = row.warmup_daily_caps === null ? null : parseWarmupCaps(row.warmup_daily_caps);
  return {
    throttleMs: row.throttle_ms ?? PACING_DEFAULTS.throttleMs,
    jitterMaxMs: row.jitter_max_ms ?? PACING_DEFAULTS.jitterMaxMs,


    atrasoNotarMs: PACING_DEFAULTS.atrasoNotarMs,
    msPorCaractere: PACING_DEFAULTS.msPorCaractere,
    atrasoMinimoMs: PACING_DEFAULTS.atrasoMinimoMs,
    atrasoMaximoMs: PACING_DEFAULTS.atrasoMaximoMs,
    windowStartHour: row.window_start_hour ?? PACING_DEFAULTS.windowStartHour,
    windowEndHour: row.window_end_hour ?? PACING_DEFAULTS.windowEndHour,


    respostaStartHour: row.window_start_hour ?? PACING_DEFAULTS.windowStartHour,
    respostaEndHour: row.window_end_hour ?? PACING_DEFAULTS.windowEndHour,
    allowSunday: row.allow_sunday ?? PACING_DEFAULTS.allowSunday,


    prospeccaoDias: parseDiasDaProspeccao(row.prospeccao_dias) ?? PACING_DEFAULTS.prospeccaoDias,
    timezone: fusoDaJanela(row.timezone, organizationTimezone),
    warmupDailyCaps: caps ?? PACING_DEFAULTS.warmupDailyCaps,
  };
}


export async function deferUntilWindowOpens(
  admin: SupabaseClient,
  organizationId: string,
  channelSessionId: string,
  now: Date = new Date(),
): Promise<string | null> {
  const knobs = await channelKnobs(admin, organizationId, channelSessionId);
  if (janelaDeEnvioAberta(now, knobs)) return null;
  return proximaAberturaDaJanela(now, knobs).toISOString();
}
