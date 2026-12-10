/** /api/v1/channel-schedules — schedule (and list) a maintenance window (#2388). */
import { randomUUID } from "node:crypto";

import type { NextRequest } from "next/server";
import { z } from "zod";

import { fail, ok } from "@/lib/api/wrappers";
import { audit } from "@/lib/audit";
import { requireSupportWrite } from "@/lib/impersonate/support";
import { requireRole } from "@/lib/auth/require-role";
import { createAdminClient } from "@/lib/supabase/admin";

export const dynamic = "force-dynamic";

/** A maintenance window does not become a plan: beyond 24h is something else. */
export const MAX_DURATION_MS = 24 * 60 * 60 * 1000;

/** The window's time-range validation, shared by create and EDIT. */
export function validateWindow(startAt: Date, endAt: Date): string | null {
  if (Number.isNaN(startAt.getTime()) || Number.isNaN(endAt.getTime())) {
    return "Invalid time: use the ISO format with a timezone.";
  }
  if (endAt.getTime() <= startAt.getTime()) {
    return "The window ends before it starts: choose an end after the start.";
  }
  if (endAt.getTime() - startAt.getTime() > MAX_DURATION_MS) {
    return "A maintenance window can't last more than 24h: for a long pause, pause manually in Connections and undo it when you're back.";
  }
  if (startAt.getTime() <= Date.now()) {
    return "The window must start in the future. To pause now, use the manual pause in Connections — this window is for when you can go to sleep.";
  }
  return null;
}

const createSchema = z
  .object({
    starts_at: z.string().min(1),
    ends_at: z.string().min(1),
    channel_session_id: z.uuid().nullish(),
  })
  .strict();

export type ScheduleRow = {
  id: string;
  organization_id: string;
  channel_session_id: string | null;
  starts_at: string;
  ends_at: string;
  status: string;
  paused_channel_ids: string[] | null;
  created_by: string | null;
  created_at: string;
  updated_at: string;
};

const COLUMNS =
  "id, organization_id, channel_session_id, starts_at, ends_at, status, paused_channel_ids, created_by, created_at, updated_at";

/** Creates the window. Nothing is paused now — the cron applies it at the scheduled time. */
export async function POST(req: NextRequest): Promise<Response> {
  const supportDenied = await requireSupportWrite();
  if (supportDenied) return supportDenied;
  const requestId = randomUUID();
  const auth = await requireRole("admin", {
    requestId,
    resource: "channel_schedules",
    allowPlatformAdmin: true,
  });
  if (!auth.ok) return auth.response;

  const parsed = createSchema.safeParse(await req.json().catch(() => null));
  if (!parsed.success) {
    return fail(
      "validation_failed",
      "Enter the window's times: starts_at and ends_at, with timezone.",
      422,
      { requestId },
    );
  }

  const startAt = new Date(parsed.data.starts_at);
  const endAt = new Date(parsed.data.ends_at);
  const recusa = validateWindow(startAt, endAt);
  if (recusa) return fail("validation_failed", recusa, 422, { requestId });

  const db = createAdminClient();
  const channel = parsed.data.channel_session_id ?? null;
  if (channel) {
    const { data: exists, error: channelError } = await db
      .from("channel_sessions")
      .select("id")
      .eq("organization_id", auth.org.orgId)
      .eq("id", channel)
      .is("archived_at", null)
      .maybeSingle();
    if (channelError) return fail("internal_error", "Couldn't check the channel.", 500, { requestId });
    if (!exists) return fail("not_found", "Channel not found.", 404, { requestId });
  }

  const { data, error } = await db
    .from("channel_schedules")
    .insert({
      organization_id: auth.org.orgId,
      channel_session_id: channel,
      starts_at: startAt.toISOString(),
      ends_at: endAt.toISOString(),
      status: "scheduled",
      created_by: auth.user.id,
    })
    .select(COLUMNS)
    .maybeSingle();
  if (error || !data) {
    return fail("internal_error", "Couldn't save the window. Check that the database is up to date.", 500, { requestId });
  }

  // The scheduler is recorded ON THE ROW (`created_by`) and in the audit trail, like every mutation.
  const agenda = data as ScheduleRow;
  void audit({
    action: "channel.schedule_created",
    actorUserId: auth.user.id,
    organizationId: auth.org.orgId,
    resourceType: "channel_schedule",
    resourceId: agenda.id,
    requestId,
    metadata: { starts_at: agenda.starts_at, ends_at: agenda.ends_at, channel_session_id: channel },
  });
  return ok({ agenda }, { requestId });
}

/** Lists the organization's windows, newest first. */
export async function GET(_req: NextRequest): Promise<Response> {
  const requestId = randomUUID();
  const auth = await requireRole("admin", {
    requestId,
    resource: "channel_schedules",
    allowPlatformAdmin: "leitura",
  });
  if (!auth.ok) return auth.response;

  const db = createAdminClient();
  const [agenda, org] = await Promise.all([
    db
      .from("channel_schedules")
      .select(COLUMNS)
      .eq("organization_id", auth.org.orgId)
      .order("starts_at", { ascending: false })
      .limit(100),
    db.from("organizations").select("timezone").eq("id", auth.org.orgId).maybeSingle(),
  ]);
  if (agenda.error) return fail("internal_error", "Couldn't load the windows.", 500, { requestId });

  return ok(
    {
      // The timezone comes from the DATABASE, not the browser: the screen builds the instant using it
      // (lib/calendar/time-zone), and the server stores an absolute timestamp.
      fuso: (org.data as { timezone: string } | null)?.timezone ?? "America/Sao_Paulo",
      agendas: (agenda.data ?? []) as ScheduleRow[],
    },
    { requestId },
  );
}
