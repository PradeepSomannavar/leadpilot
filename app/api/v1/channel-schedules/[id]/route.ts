/** Edit and cancel a maintenance window (#2388). */
import { randomUUID } from "node:crypto";

import type { NextRequest } from "next/server";
import { z } from "zod";

import { fail, ok } from "@/lib/api/wrappers";
import { audit } from "@/lib/audit";
import { requireSupportWrite } from "@/lib/impersonate/support";
import { requireRole } from "@/lib/auth/require-role";
import { createAdminClient } from "@/lib/supabase/admin";
import { validateWindow } from "../route";

export const dynamic = "force-dynamic";
type Context = { params: Promise<{ id: string }> };

/** What an operator CAN change in a scheduled window: the two timestamps. */
const editarSchema = z
  .object({
    starts_at: z.string().min(1),
    ends_at: z.string().min(1),
  })
  .strict();

/** Edit a window that HAS NOT started yet (#2388). */
export async function PATCH(req: NextRequest, { params }: Context): Promise<Response> {
  const supportDenied = await requireSupportWrite();
  if (supportDenied) return supportDenied;
  const requestId = randomUUID();
  const auth = await requireRole("admin", {
    requestId,
    resource: "channel_schedules",
    allowPlatformAdmin: true,
  });
  if (!auth.ok) return auth.response;

  const { id } = await params;
  if (!z.uuid().safeParse(id).success) return fail("not_found", "Window not found.", 404, { requestId });

  const parsed = editarSchema.safeParse(await req.json().catch(() => null));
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
  const { data: current, error } = await db
    .from("channel_schedules")
    .select("id, status")
    .eq("organization_id", auth.org.orgId)
    .eq("id", id)
    .maybeSingle();
  if (error) return fail("internal_error", "Couldn't load the window.", 500, { requestId });
  if (!current) return fail("not_found", "Window not found.", 404, { requestId });

  const currentStatus = (current as { status: string }).status;
  if (currentStatus !== "scheduled") {
    return fail(
      "conflict",
      "You can only edit a window that hasn't started yet — a window in progress has already paused connections, and a finished one is in the past.",
      409,
      { requestId },
    );
  }

  // The status filter is the guard: a race with the cron (which changed the
  // window to `running` at its start minute) loses the claim and receives …
  const { data, error: updateError } = await db
    .from("channel_schedules")
    .update({
      starts_at: startAt.toISOString(),
      ends_at: endAt.toISOString(),
      updated_at: new Date().toISOString(),
    })
    .eq("organization_id", auth.org.orgId)
    .eq("id", id)
    .eq("status", "scheduled")
    .select("id, starts_at, ends_at, status");
  if (updateError) return fail("internal_error", "Couldn't save the window.", 500, { requestId });

  const changed = ((data ?? []) as Array<{ id: string }>).length > 0;
  if (!changed) {
    return fail(
      "conflict",
      "The window changed status while you were editing — reload to see the current status.",
      409,
      { requestId },
    );
  }

  void audit({
    action: "channel.schedule_updated",
    actorUserId: auth.user.id,
    organizationId: auth.org.orgId,
    resourceType: "channel_schedule",
    resourceId: id,
    requestId,
    metadata: { starts_at: startAt.toISOString(), ends_at: endAt.toISOString() },
  });

  return ok({ id, starts_at: startAt.toISOString(), ends_at: endAt.toISOString(), mudou: true }, { requestId });
}

export async function DELETE(req: NextRequest, { params }: Context): Promise<Response> {
  const supportDenied = await requireSupportWrite();
  if (supportDenied) return supportDenied;
  const requestId = randomUUID();
  const auth = await requireRole("admin", {
    requestId,
    resource: "channel_schedules",
    allowPlatformAdmin: true,
  });
  if (!auth.ok) return auth.response;

  const { id } = await params;
  // After role authorization: without it, 403; with it, an ID that is not a UUID means the window does not
  // exist (404), rather than a Postgres error (22P02).
  if (!z.uuid().safeParse(id).success) return fail("not_found", "Window not found.", 404, { requestId });
  const db = createAdminClient();

  const { data: agenda, error } = await db
    .from("channel_schedules")
    .select("id, status")
    .eq("organization_id", auth.org.orgId)
    .eq("id", id)
    .maybeSingle();
  if (error) return fail("internal_error", "Couldn't load the window.", 500, { requestId });
  if (!agenda) return fail("not_found", "Window not found.", 404, { requestId });

  const currentStatus = (agenda as { status: string }).status;
  if (currentStatus === "cancelled") {
    return ok({ id, status: "cancelled", mudou: false }, { requestId });
  }
  if (currentStatus === "done") {
    return fail("conflict", "This window has already ended — canceling doesn't undo what it did.", 409, { requestId });
  }

  // The status filter is the two-way guard: a race with another request
  // (or with the cron itself) cannot apply twice; only one request "wins" the row.
  const { data, error: updateError } = await db
    .from("channel_schedules")
    .update({ status: "cancelled", updated_at: new Date().toISOString() })
    .eq("organization_id", auth.org.orgId)
    .eq("id", id)
    .in("status", ["scheduled", "running"])
    .select("id");
  if (updateError) return fail("internal_error", "Could not cancel the window.", 500, { requestId });
  const changed = ((data ?? []) as Array<{ id: string }>).length > 0;
  if (changed) {
    void audit({
      action: "channel.schedule_cancelled",
      actorUserId: auth.user.id,
      organizationId: auth.org.orgId,
      resourceType: "channel_schedule",
      resourceId: id,
      requestId,
      metadata: { status_anterior: currentStatus },
    });
  }

  return ok({ id, status: "cancelled", mudou: changed }, { requestId });
}
