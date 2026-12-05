/** channel-health — the watchdog that ASKS whether the connection is up. */
import { randomUUID } from "node:crypto";
import type { NextRequest } from "next/server";

import { fail, ok } from "@/lib/api/wrappers";
import {
  CHANNEL_SESSION_REF_COLUMNS,
  DEFAULT_CHANNEL_PROVIDER,
  getAdapter,
  resolveSessionRef,
  isKnownNonMessagingChannel,
  type ChannelProvider,
  type ChannelSessionRef,
} from "@/lib/channels";
import {
  numberDefect,
  judgeDisconnect,
  reasonToWrite,
  synchronizeConnectionHealth,
} from "@/lib/channels/health";
import { normalizeLanguage, type Idioma } from "@/lib/i18n/idiomas";
import { isE2ESessionName } from "@/lib/channels/sessoes-e2e";
import { logger } from "@/lib/logger";
import { createAdminClient } from "@/lib/supabase/admin";
import { authorizeCron } from "@/lib/auth/cron-auth";
import { idleResource } from "@/lib/cron/piso-ocioso";

export const dynamic = "force-dynamic";

/** Per-run cap. Each session is a network call to the transport. */
const LIMIT = 50;

type SessionRow = ChannelSessionRef & {
  id: string;
  organization_id: string;
  status: string | null;
    /** Why a connected number is unhealthy (`motivoParaGravar`); the Connections screen shows it. */
  status_reason: string | null;
  display_name: string | null;
  phone_number: string | null;
  archived_at: string | null;
    /** Consecutive bad observations — the anti-flapping counter lives here. */
  consecutive_health_fails: number | null;
};

/** On read failure, the alert is sent in Portuguese — it is never suppressed. */
async function organizationLanguage(
  admin: ReturnType<typeof createAdminClient>,
  organizationId: string,
): Promise<Idioma> {
  const { data } = await admin.from("organizations").select("locale").eq("id", organizationId).maybeSingle();
  return normalizeLanguage((data as { locale?: string | null } | null)?.locale);
}

/** WHAT RUNS AFTER THE IDLE-FLOOR GATE (#3773), in file order. */
const PASSOS_DEPOIS_DO_PORTAO = [
  "const admin",
  "const {data, error}",
  "if (error)",
  "const sessoes",
  "let verificadas",
  "const desfechos",
  "let ignoradas",
  "for (s of sessoes)",
  "return",
] as const;
void PASSOS_DEPOIS_DO_PORTAO;

async function handle(req: NextRequest): Promise<Response> {
  const requestId = randomUUID();

  if (!authorizeCron(req)) {
    return fail("forbidden", "Cron secret missing or invalid.", 403, { requestId });
  }

    // IDLE FLOOR (#3731): without an active channel session, there's no channel health to watch.
  if (await idleResource("canal_vigiado")) return ok({ pulado: "recurso_ocioso" }, { requestId });

  const admin = createAdminClient();

    // Archived means intentionally turned off, and alerting that a
    // retired connection is down is exactly the noise that makes an operator …
  const { data, error } = await admin
    .from("channel_sessions")
    .select(
      `id, organization_id, status, status_reason, display_name, phone_number, archived_at, consecutive_health_fails, ${CHANNEL_SESSION_REF_COLUMNS}`,
    )
    .is("archived_at", null)
    .limit(LIMIT);

  if (error) {
    logger.error("[channel-health] query falhou", { detail: error.message, requestId });
    return fail("internal_error", error.message, 500, { requestId });
  }

  const sessoes = (data ?? []) as SessionRow[];
  let verificadas = 0;
  const desfechos: Record<string, number> = {};
  let ignoradas = 0;

  for (const s of sessoes) {
        // A KNOWN channel that doesn't transport messages has no message health to
        // monitor — the voice-call row (spec 18) is one such channel.
    if (isKnownNonMessagingChannel(s.provider)) {
      ignoradas++;
      continue;
    }

    try {
            // A test session isn't anyone's connection (#1032): e2e seeds
            // write to `channel_sessions` and nothing deletes the row, so it remains …
      const sessionRef = resolveSessionRef(s);
      if (isE2ESessionName(sessionRef)) {
        ignoradas++;
        continue;
      }

            // Ask the CHANNEL, not the provider: whoever has a session to check
            // implements `checkHealth`;
      const adapter = getAdapter((s.provider ?? DEFAULT_CHANNEL_PROVIDER) as ChannelProvider);
      if (!adapter.checkHealth || !sessionRef) continue;

      const health = await adapter.checkHealth({
        organizationId: s.organization_id,
        sessionRef,
      });
      verificadas++;

            // Measured: the official connection flapped for 5 minutes and the two messages
            // sent during that interval stayed `queued` forever.
      const previousCount = s.consecutive_health_fails ?? 0;
      const verdict = judgeDisconnect(health, previousCount);
      if (verdict.contador !== previousCount) {
        await admin
          .from("channel_sessions")
          .update({ consecutive_health_fails: verdict.contador })
          .eq("id", s.id)
          .eq("organization_id", s.organization_id);
      }

            // Until confirmed, the world stays as it was: no new status in the
            // database, no alert. This absorbs the flap.
      if (verdict.contador > 0 && !verdict.confirmada) {
        desfechos.aguardando_confirmacao = (desfechos.aguardando_confirmacao ?? 0) + 1;
        continue;
      }

            // The new status applies to the database, but ONLY when the check succeeded:
      let finalStatus = s.status;
      if (health.reachable && health.status && health.status !== s.status) {
        finalStatus = health.status;
        const now = new Date().toISOString();
        await admin
          .from("channel_sessions")
          .update({ status: health.status, last_status_change_at: now })
          .eq("id", s.id)
          .eq("organization_id", s.organization_id);
      }

            // An unhealthy connected number (can't receive, restricted sending) doesn't change
            // status — blocking sending would be worse — so the issue goes to …
      const reason = reasonToWrite(health, s.status_reason);
      if (reason !== undefined) {
        await admin
          .from("channel_sessions")
          .update({ status_reason: reason })
          .eq("id", s.id)
          .eq("organization_id", s.organization_id);
      }

      const label = s.display_name ?? s.phone_number ?? "no name";
      const outcome = await synchronizeConnectionHealth(
        admin,
        { id: s.id, organization_id: s.organization_id, status: finalStatus, status_reason: s.status_reason },
        health,
        label,
        "varredura",
                // The unhealthy-number alert uses the organization's locale.
        numberDefect(health.detail) ? await organizationLanguage(admin, s.organization_id) : "en",
      );
      desfechos[outcome] = (desfechos[outcome] ?? 0) + 1;
    } catch (err) {
            // One problematic session doesn't abort the batch — the others still need
            // monitoring, and this is exactly the kind of run where another may have gone down.
      logger.warn("[channel-health] falhou numa sessão", {
        sessionId: s.id,
        detail: err instanceof Error ? err.message : "erro",
        requestId,
      });
    }
  }

  return ok({ sessoes: sessoes.length, verificadas: verificadas, ignoradas: ignoradas, ...desfechos }, { requestId });
}

export const GET = handle;
export const POST = handle;
