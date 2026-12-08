import { randomUUID } from "node:crypto";
import type { NextRequest } from "next/server";
import { z } from "zod";

import { audit } from "@/lib/audit";
import { fail, ok } from "@/lib/api/wrappers";
import { requireSupportWrite } from "@/lib/impersonate/support";
import { requireRole } from "@/lib/auth/require-role";
import { createAdminClient } from "@/lib/supabase/admin";
import { channelDisabled } from "@/lib/channels/desativado";
import { synchronizePauseNotice } from "@/lib/channels/central-de-pausa";

export const dynamic = "force-dynamic";

/** BULK ACTION in the Connections Center (issue #2387). */

/** Same cap as the leads batch (`AT-06`): a typical installation has dozens. */
export const MAX_BATCH_SIZE = 50;

const batchSchema = z
  .object({
    disabled: z.boolean(),
    ids: z.array(z.uuid()).min(1).max(MAX_BATCH_SIZE),
  })
  .strict();

/** What the bulk action did — the counts shown in the screen toast. */
export type BulkPauseResult = {
  /** Requested state (`true` = pause, `false` = resume). */
  disabled: boolean;
  /** IDs received, after deduplication. */
  pedidos: number;
  /** Changed now (one RPC and one audit per channel). */
  alterados: number;
  /** Already in the target state: no RPC, no audit. */
  jaEstavam: number;
  /** Archived: excluded from the operation, not an error. */
  arquivados: number;
  /** IDs that did not succeed — in the order requested. */
  falharam: string[];
};

export async function PATCH(req: NextRequest): Promise<Response> {
  const supportDenied = await requireSupportWrite();
  if (supportDenied) return supportDenied;

  const requestId = randomUUID();
  const auth = await requireRole("admin", {
    requestId,
    resource: "channel_sessions",
    allowPlatformAdmin: true,
  });
  if (!auth.ok) return auth.response;

  const parsed = batchSchema.safeParse(await req.json().catch(() => null));
  if (!parsed.success) {
    return fail(
      "validation_failed",
      `Provide disabled and a list of 1 to ${MAX_BATCH_SIZE} channel ids.`,
      422,
      { requestId },
    );
  }

  // A duplicate ID in the request does not cause duplicate writes or audits: one action per
  // channel, while `pedidos` counts what the screen actually requested.
  const ids = [...new Set(parsed.data.ids)];
  const { disabled } = parsed.data;

  const admin = createAdminClient();
  const { data: rows, error } = await admin
    .from("channel_sessions")
    .select("id, metadata, archived_at")
    .eq("organization_id", auth.org.orgId)
    .in("id", ids);
  if (error) {
    return fail(
      "internal_error",
      "Couldn't read the channels' status. Check that the database is up to date.",
      500,
      { requestId },
    );
  }

  const changed: string[] = [];
  const alreadyInTarget: string[] = [];
  const failed = new Set<string>();
  const found = new Set<string>();
  let archived = 0;

  for (const row of rows ?? []) {
    const id = String(row.id);
    found.add(id);
    if (row.archived_at !== null) {
      // Deleted channels are not paused or resumed: excluded from the operation, without error or audit.
      archived += 1;
      continue;
    }
    if (channelDisabled(row.metadata) === disabled) {
      // Already in the target state: declared idempotency, not repeated.
      alreadyInTarget.push(id);
      continue;
    }
    const { data: changedCount, error: rpcError } = await admin.rpc("fn_definir_canal_desativado", {
      p_org: auth.org.orgId,
      p_canal: id,
      p_desativado: disabled,
    });
    // `changedCount !== 1` covers a channel archived/deleted between the read
    // and write: the RPC filters `archived_at is null` and returns 0 rows.
    if (rpcError || changedCount !== 1) {
      failed.add(id);
      continue;
    }
    changed.push(id);
    void audit({
      action: disabled ? "channel.disabled" : "channel.enabled",
      actorUserId: auth.user.id,
      organizationId: auth.org.orgId,
      resourceType: "channel_session",
      resourceId: id,
      requestId,
      metadata: { disabled },
    });
  }

  // An ID missing from the read does not exist in this organization (or never
  // existed): return a named failure, never false success.
  for (const id of ids) if (!found.has(id)) failed.add(id);

  // One Connections Center item PER changed channel (criterion 5 of #2389) — the same
  // count as the audit:
  const actor = (auth.user.full_name ?? "").trim() || auth.user.email || auth.user.id;
  await Promise.all(
    changed.map((channel) =>
      synchronizePauseNotice(
        admin,
        { id: channel, organization_id: auth.org.orgId },
        { autor: actor, idioma: auth.user.idioma },
      ),
    ),
  );

  return ok(
    {
      disabled,
      pedidos: ids.length,
      alterados: changed.length,
      jaEstavam: alreadyInTarget.length,
      arquivados: archived,
      falharam: ids.filter((id) => failed.has(id)),
    } satisfies BulkPauseResult,
    { requestId },
  );
}
