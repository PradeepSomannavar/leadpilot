/**
 * GET /api/v1/conversations/[id]/retention — recent vetoes from the before_send
 * chain for this conversation's contact (Visible Operations F2-i).
 */
import { randomUUID } from "node:crypto";
import { type NextRequest } from "next/server";

import { PACING_DEFAULTS } from "@/lib/agent-engine/pacing/defaults";
import { janelaDeEnvioAberta } from "@/lib/agent-engine/pacing/engine";
import { fusoDaJanela } from "@/lib/agent-engine/pacing/store";
import type { TipoDeEnvio } from "@/lib/agent-engine/guardrails/before-send";
import { ok, fail } from "@/lib/api/wrappers";
import { loadAuthUser } from "@/lib/auth/server";
import { apiActiveOrganization } from "@/lib/auth/require-role";
import { traduzir } from "@/lib/i18n/dicionario";
import { createClient } from "@/lib/supabase/server";

export const dynamic = "force-dynamic";

/** Only recent vetoes matter to the UI — older entries are history, not alerts. */
const RETENTION_LOOKBACK_MS = 24 * 60 * 60 * 1000;

interface RouteContext {
  params: Promise<{ id: string }>;
}

export async function GET(_req: NextRequest, ctx: RouteContext): Promise<Response> {
  const requestId = randomUUID();
  const { id } = await ctx.params;
  const supabase = await createClient();

  const {
    data: { user },
    error: authError,
  } = await supabase.auth.getUser();
  if (authError || !user) {
    return fail("unauthenticated", "Auth required.", 401, { requestId });
  }

  const authUser = await loadAuthUser();
  const t = (text: string) => traduzir(text, authUser?.idioma ?? "en");
  const activeOrganization = await apiActiveOrganization(authUser, requestId);
  if (!activeOrganization.ok) return activeOrganization.response;
  const activeOrg = activeOrganization.org;
  if (!activeOrg) {
    return fail("no_active_org", t("No active organization."), 403, { requestId });
  }

  const { data: conversation, error: conversationError } = await supabase
    .from("conversations")
    .select("id, contact_id, channel_session_id")
    .eq("organization_id", activeOrg.orgId)
    .eq("id", id)
    .maybeSingle();
  if (conversationError) {
    return fail("internal_error", t("Failed to load conversation."), 500, { requestId });
  }
  if (!conversation) {
    return fail("not_found", t("Conversation not found."), 404, { requestId });
  }

  const since = new Date(Date.now() - RETENTION_LOOKBACK_MS).toISOString();
  const { data: traces, error: traceError } = await supabase
    .from("before_send_traces")
    .select("id, created_at, vetoed_gate, vetoed_code, tipo_envio")
    .eq("organization_id", activeOrg.orgId)
    .eq("contact_id", conversation.contact_id)
    .not("vetoed_gate", "is", null)
    .gte("created_at", since)
    .order("created_at", { ascending: false })
    .limit(5);
  if (traceError) {
    return fail("internal_error", t("Failed to load retention traces."), 500, { requestId });
  }

  // Number settings (a NULL column uses the engine's conservative default) —
  // the UI uses this context to say WHICH window held the send, not a generic one.
  const [{ data: knobs }, { data: orgRow }, { data: lastOutbound }] = await Promise.all([
    supabase
      .from("channel_knobs")
      .select(
        "window_start_hour, window_end_hour, resposta_start_hour, resposta_end_hour, allow_sunday, timezone",
      )
      .eq("organization_id", activeOrg.orgId)
      .eq("channel_session_id", conversation.channel_session_id)
      .maybeSingle(),
    // Without a number-specific timezone, the engine evaluates the organization's timezone.
    supabase.from("organizations").select("timezone").eq("id", activeOrg.orgId).maybeSingle(),
    supabase
      .from("messages")
      .select("created_at")
      .eq("organization_id", activeOrg.orgId)
      .eq("conversation_id", id)
      .eq("direction", "outbound")
      .order("created_at", { ascending: false })
      .limit(1)
      .maybeSingle(),
  ]);

  // The SAME timezone the engine uses (`fusoDaJanela`): channel override →
  // organization timezone → default.
  const replyStartHour =
    knobs?.resposta_start_hour ?? knobs?.window_start_hour ?? PACING_DEFAULTS.respostaStartHour;
  const replyEndHour =
    knobs?.resposta_end_hour ?? knobs?.window_end_hour ?? PACING_DEFAULTS.respostaEndHour;
  const sendStartHour = knobs?.window_start_hour ?? PACING_DEFAULTS.windowStartHour;
  const sendEndHour = knobs?.window_end_hour ?? PACING_DEFAULTS.windowEndHour;
  const timezone = fusoDaJanela(knobs?.timezone, (orgRow as { timezone?: string | null } | null)?.timezone);
  const allowSunday = knobs?.allow_sunday ?? PACING_DEFAULTS.allowSunday;

  // The engine's EFFECTIVE settings for both pairs: `janelaDeEnvioAberta` reads
  // `window*` when `resposta=false` and `resposta*` when `true`, so both …
  const effectiveSettings = {
    ...PACING_DEFAULTS,
    windowStartHour: sendStartHour,
    windowEndHour: sendEndHour,
    respostaStartHour: replyStartHour,
    respostaEndHour: replyEndHour,
    allowSunday,
    timezone,
  };

  /** Veto type — `null` in the database means a row predating 0535, which was a reply. */
  const getTraceType = (trace: { tipo_envio?: string | null }): TipoDeEnvio =>
    trace.tipo_envio === "disparo" ? "disparo" : "resposta";

  // The alert reports the state NOW, not historical state:
  const now = new Date();
  const lastOutboundAt = (lastOutbound as { created_at?: string } | null)?.created_at ?? null;
  const isWindowOpenNow = (type: TipoDeEnvio): boolean =>
    janelaDeEnvioAberta(now, effectiveSettings, type === "resposta");
  const currentTraces = (traces ?? []).filter((trace) => {
    if (lastOutboundAt !== null && Date.parse(trace.created_at) <= Date.parse(lastOutboundAt)) return false;
    return !(trace.vetoed_code === "outside_window" && isWindowOpenNow(getTraceType(trace)));
  });

  // The context used by the UI to compose its copy names the send window it
  // explains — the type of the most recent veto, not always the …
  const alertType = currentTraces[0] !== undefined ? getTraceType(currentTraces[0]) : "resposta";
  const context = {
    window_start_hour: alertType === "disparo" ? sendStartHour : replyStartHour,
    window_end_hour: alertType === "disparo" ? sendEndHour : replyEndHour,
    allow_sunday: allowSunday,
    timezone,
  };

  return ok({ retentions: currentTraces, context }, { requestId });
}
