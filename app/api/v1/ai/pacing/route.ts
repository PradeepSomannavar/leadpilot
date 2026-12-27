import { requireSupportWrite } from "@/lib/impersonate/support";
/** Visible Operation Epic (F2ii) — anti-ban knobs per connection. */
import { randomUUID } from "node:crypto";
import { type NextRequest } from "next/server";

import { ok, fail } from "@/lib/api/wrappers";
import { audit } from "@/lib/audit";
import { requireRole } from "@/lib/auth/require-role";
import { createAdminClient } from "@/lib/supabase/admin";
import { translate } from "@/lib/i18n/dicionario";
import { MESSAGE_PROVIDERS } from "@/lib/channels/capabilities";
import { getRequestPool } from "@/lib/agent-engine/db/request-pool";
import { releaseSessionDeferredJobs } from "@/lib/agent-engine/pacing/window-adiados";
import { logger } from "@/lib/logger";
import {
  pacingKnobsUpdateSchema,
  knobsView,
  effectiveKnobs,
  windowIsValid,
  WARMUP_SKIPPED,
  type ChannelKnobsRow,
} from "@/lib/ai/pacing-knobs";

export const dynamic = "force-dynamic";

const KNOB_COLUMNS =
  // Both windows go into the SELECT: without `reply_*` here, the Anti-ban
  // sheet would show 7h-22h as if it were the reply window — and it's the SEND one.
  "throttle_ms, jitter_max_ms, window_start_hour, window_end_hour, reply_start_hour, reply_end_hour, allow_sunday, prospecting_days, timezone, warmup_daily_caps, number_activated_at, notice_delay_ms, ms_per_character, min_delay_ms, max_delay_ms";

function dbRowToKnobsRow(row: Record<string, unknown> | null): ChannelKnobsRow | null {
  if (!row) return null;
  return {
    throttle_ms: (row.throttle_ms as number | null) ?? null,
    jitter_max_ms: (row.jitter_max_ms as number | null) ?? null,
    window_start_hour: (row.window_start_hour as number | null) ?? null,
    window_end_hour: (row.window_end_hour as number | null) ?? null,
    resposta_start_hour: (row.reply_start_hour as number | null) ?? null,
    resposta_end_hour: (row.reply_end_hour as number | null) ?? null,
    atraso_notar_ms: (row.notice_delay_ms as number | null) ?? null,
    ms_por_caractere: (row.ms_per_character as number | null) ?? null,
    atraso_minimo_ms: (row.min_delay_ms as number | null) ?? null,
    atraso_maximo_ms: (row.max_delay_ms as number | null) ?? null,
    allow_sunday: (row.allow_sunday as boolean | null) ?? null,
    prospeccao_dias: (row.prospecting_days as number[] | null) ?? null,
    timezone: (row.timezone as string | null) ?? null,
    warmup_daily_caps: (row.warmup_daily_caps as number[] | null) ?? null,
    number_activated_at: (row.number_activated_at as string | null) ?? null,
  };
}

function knobFieldsToDb(fields: Record<string, unknown>): Record<string, unknown> {
  const map: Record<string, string> = {
    resposta_start_hour: "reply_start_hour",
    resposta_end_hour: "reply_end_hour",
    prospeccao_dias: "prospecting_days",
    atraso_notar_ms: "notice_delay_ms",
    ms_por_caractere: "ms_per_character",
    atraso_minimo_ms: "min_delay_ms",
    atraso_maximo_ms: "max_delay_ms",
  };
  const out: Record<string, unknown> = {};
  for (const [k, v] of Object.entries(fields)) {
    if (v !== undefined) out[map[k] ?? k] = v;
  }
  return out;
}

/**
 * `organizations.timezone`, for the screen to show the timezone in which the engine evaluates the
 * window of whoever didn't choose one on the number (`fusoDaJanela`).
 */
async function readOrganizationTimezone(
  admin: ReturnType<typeof createAdminClient>,
  orgId: string,
): Promise<string | null> {
  const { data } = await admin.from("organizations").select("timezone").eq("id", orgId).maybeSingle();
  return (data as { timezone?: string | null } | null)?.timezone ?? null;
}

export async function GET(): Promise<Response> {
  const requestId = randomUUID();
  const authz = await requireRole("agent", { requestId, resource: "channel_knobs" });
  if (!authz.ok) return authz.response;
  const t = (text: string) => translate(text, authz.user.idioma);
  const { org } = authz;

  const admin = createAdminClient();
  const [{ data: sessions, error: sErr }, { data: knobs, error: kErr }, orgTimezone] = await Promise.all([
    admin
      .from("channel_sessions")
      .select("id, waha_session_name, display_name, phone_number, status, daily_message_limit")
      .eq("organization_id", org.orgId)
      // An archived channel was deleted by the user: it doesn't come back as an option here.
      .is("archived_at", null)
      // Sending pace is a MESSAGE channel rule. The voice call row
      // (spec 18) doesn't fire anything and has no interval to calibrate.
      .in("provider", [...MESSAGE_PROVIDERS])
      .order("created_at", { ascending: true }),
    admin
      .from("channel_knobs")
      .select(`channel_session_id, ${KNOB_COLUMNS}`)
      .eq("organization_id", org.orgId),
    readOrganizationTimezone(admin, org.orgId),
  ]);
  if (sErr || kErr) {
    return fail("internal_error", t("Failed to load connections/knobs."), 500, { requestId });
  }

  const byuSession = new Map<string, ChannelKnobsRow>(
    (knobs ?? []).map((k) => [
      k.channel_session_id as string,
      dbRowToKnobsRow(k as unknown as Record<string, unknown>)!,
    ]),
  );
  const items = (sessions ?? []).map((s) => ({
    channel_session: s,
    ...knobsView(byuSession.get(s.id) ?? null, new Date(), orgTimezone),
  }));
  return ok({ items }, { requestId });
}

export async function PUT(req: NextRequest): Promise<Response> {
  const supportDenied = await requireSupportWrite();
  if (supportDenied) return supportDenied;

  const requestId = randomUUID();
  const authz = await requireRole("manager", { requestId, resource: "channel_knobs" });
  if (!authz.ok) return authz.response;
  const t = (text: string) => translate(text, authz.user.idioma);
  const { user: authUser, org } = authz;

  let raw: unknown;
  try {
    raw = await req.json();
  } catch {
    return fail("invalid_request", t("Invalid JSON body."), 400, { requestId });
  }
  const parsed = pacingKnobsUpdateSchema.safeParse(raw);
  if (!parsed.success) {
    return fail("validation_failed", t("Invalid fields."), 422, {
      requestId,
      details: parsed.error.flatten(),
    });
  }
  const {
    channel_session_id,
    daily_message_limit,
    skip_warmup,
    number_activated_at,
    ...directFields
  } = parsed.data;
  // `skip_warmup` is the SCREEN's question; the column stores the shape the engine reads.
  // The translation lives here, in a single place:
  const knobFields = {
    ...directFields,
    // `null` on the date means "I'm not declaring it", NEVER "write null":
    ...(number_activated_at != null ? { number_activated_at } : {}),
    ...(skip_warmup !== undefined
      ? { warmup_daily_caps: skip_warmup ? [...WARMUP_SKIPPED] : null }
      : {}),
  };

  const admin = createAdminClient();
  const { data: session } = await admin
    .from("channel_sessions")
    .select("id")
    .eq("id", channel_session_id)
    .eq("organization_id", org.orgId)
    // The SAME filter as the GET, and not for symmetry: without it the screen hid the
    // deleted connection and the route kept accepting knob and daily cap writes
    // on it — live configuration hanging on a channel that no longer sends, waiting
    // to confuse whoever investigates the next send that didn't go out.
    .is("archived_at", null)
    .maybeSingle();
  if (!session) {
    return fail("session_not_found", t("Connection not found in this organization."), 404, {
      requestId,
    });
  }

  // Validates the RESULTING WINDOW (sent over the current state): a partial update
  // can't leave start >= end in the effective value.
  const { data: currentRow } = await admin
    .from("channel_knobs")
    .select(KNOB_COLUMNS)
    .eq("organization_id", org.orgId)
    .eq("channel_session_id", channel_session_id)
    .maybeSingle();
  const merged: ChannelKnobsRow = {
    ...(dbRowToKnobsRow(currentRow as unknown as Record<string, unknown> | null) ?? {
      throttle_ms: null,
      jitter_max_ms: null,
      window_start_hour: null,
      window_end_hour: null,
      resposta_start_hour: null,
      resposta_end_hour: null,
      atraso_notar_ms: null,
      ms_por_caractere: null,
      atraso_minimo_ms: null,
      atraso_maximo_ms: null,
      allow_sunday: null,
      prospeccao_dias: null,
      timezone: null,
      warmup_daily_caps: null,
    }),
    ...knobFields,
  };
  const eff = effectiveKnobs(merged);
  if (!windowIsValid(eff.windowStartHour, eff.windowEndHour)) {
    return fail(
      "validation_failed",
      `Invalid window: the start (${eff.windowStartHour}h) must be before the end (${eff.windowEndHour}h).`,
      422,
      { requestId },
    );
  }
  // The REPLY window is validated by the same resulting pair (0495).
  if (!windowIsValid(eff.respostaStartHour, eff.respostaEndHour)) {
    return fail(
      "validation_failed",
      `Invalid reply window: the start (${eff.respostaStartHour}h) must be before the end (${eff.respostaEndHour}h). Use 0 and 24 to reply at any time.`,
      422,
      { requestId },
    );
  }
  // Human delay (0499), by the same resulting pair: with both written the
  // database CHECK would refuse it and the screen would read a generic 500;
  if (eff.atrasoMinimoMs > eff.atrasoMaximoMs) {
    return fail(
      "validation_failed",
      `Invalid human delay: the minimum (${eff.atrasoMinimoMs} ms) must be less than or equal to the maximum (${eff.atrasoMaximoMs} ms).`,
      422,
      { requestId },
    );
  }

  if (Object.keys(knobFields).length > 0) {
    const { error: upErr } = await admin.from("channel_knobs").upsert(
      {
        organization_id: org.orgId,
        channel_session_id,
        ...knobFieldsToDb(knobFields),
      },
      { onConflict: "organization_id,channel_session_id" },
    );
    if (upErr) {
      // The raw reason goes in `details`, not in the `message` the operator reads:
      return fail("internal_error", t("Failed to save the knobs."), 500, {
        requestId,
        details: { motivo: upErr.message },
      });
    }

    // #3383 — THE WINDOW CHANGES NOW, NOT ON THE NEXT CONTACT.
    try {
      const soltos = await releaseSessionDeferredJobs(getRequestPool(), {
        organizationId: org.orgId,
        channelSessionId: channel_session_id,
      });
      if (soltos > 0) {
        logger.info("[pacing] turnos adiados soltos pela janela de resposta que acabou de abrir", {
          organization_id: org.orgId,
          channel_session_id,
          soltos,
          resposta: `${eff.respostaStartHour}h-${eff.respostaEndHour}h`,
        });
      }
    } catch (err) {
      logger.warn("[pacing] não consegui reavaliar os turnos adiados pela janela de resposta", {
        organization_id: org.orgId,
        channel_session_id,
        error: (err instanceof Error ? err.message : String(err)).slice(0, 160),
      });
    }
  }

  if (daily_message_limit !== undefined) {
    const { error: dlErr } = await admin
      .from("channel_sessions")
      .update({ daily_message_limit })
      .eq("id", channel_session_id)
      .eq("organization_id", org.orgId);
    if (dlErr) {
      return fail("internal_error", t("Failed to save the daily cap."), 500, { requestId });
    }
  }

  await audit({
    action: "ai.pacing_knobs_updated",
    actorUserId: authUser.id,
    organizationId: org.orgId,
    resourceType: "channel_knobs",
    resourceId: channel_session_id,
    metadata: { ...knobFields, daily_message_limit: daily_message_limit ?? null },
  });

  const { data: savedRow } = await admin
    .from("channel_knobs")
    .select(KNOB_COLUMNS)
    .eq("organization_id", org.orgId)
    .eq("channel_session_id", channel_session_id)
    .maybeSingle();
  return ok(
    {
      channel_session_id,
      ...knobsView(
        (savedRow as unknown as ChannelKnobsRow) ?? null,
        new Date(),
        await readOrganizationTimezone(admin, org.orgId),
      ),
    },
    { requestId },
  );
}
