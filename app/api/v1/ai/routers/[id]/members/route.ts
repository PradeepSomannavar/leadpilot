import { requireSupportWrite } from "@/lib/impersonate/support";
/**
 * PUT /api/v1/ai/routers/:id/members — replaces the router's ENTIRE member
 * list (admin), audit `ai.router_members_updated`.
 */
import { randomUUID } from "node:crypto";
import { type NextRequest } from "next/server";
import { z } from "zod";
import type { PoolClient } from "pg";

import { resolveAuthDual, tetoDeEscritaDoToken } from "@/lib/api/auth-dual";
import { ok, fail } from "@/lib/api/wrappers";
import { audit } from "@/lib/audit";
import { getRequestPool } from "@/lib/agent-engine/db/request-pool";
import { writeRouterMembers } from "@/lib/ai/agents/router-members";
import { replaceRouterMembersHttp } from "@/lib/ai/agents/router-members-http";
import { createAdminClient } from "@/lib/supabase/admin";
import { traduzir } from "@/lib/i18n/dicionario";

export const dynamic = "force-dynamic";

type RouteCtx = { params: Promise<{ id: string }> };

const UUID_RX = /^[0-9a-f]{8}-[0-9a-f]{4}-[0-9a-f]{4}-[0-9a-f]{4}-[0-9a-f]{12}$/i;

const memberInputSchema = z.object({
  agent_id: z.string().uuid(),
  intent_name: z.string().min(1).max(120),
  intent_description: z.string().min(1).max(2000),
  examples: z.array(z.string()).default([]),
  // Without this line Zod silently dropped the field and the intent → service-script link
  // was never written (review of #1573, B2).
  flow_pointer_id: z.string().uuid().nullable().default(null),
  // #2155 — DESTINATION pipeline/stage when the intent matches. Without a destination, the
  // routing keeps choosing only the agent (previous behavior).
  pipeline_id: z.string().uuid().nullable().default(null),
  stage_id: z.string().uuid().nullable().default(null),
}).refine((m) => m.stage_id === null || m.pipeline_id !== null, {
  message: "stage_id exige pipeline_id",
  path: ["stage_id"],
});

const membersPutSchema = z.object({
  members: z.array(memberInputSchema),
});

export async function PUT(req: NextRequest, ctx: RouteCtx): Promise<Response> {
  const supportDenied = await requireSupportWrite();
  if (supportDenied) return supportDenied;

  const requestId = randomUUID();
  const { id } = await ctx.params;
  if (!UUID_RX.test(id)) {
    return fail("invalid_request", "invalid id.", 400, { requestId });
  }

  const authz = await resolveAuthDual(req, {
    requestId,
    resource: "ai_routers",
    role: "admin",
    scope: "config:write",
    tokenRole: "admin",
  });
  if (!authz.ok) return authz.response;
  const t = (text: string) => traduzir(text, authz.idioma ?? "en");
  const { organizationId, actor } = authz;

  const cap = await tetoDeEscritaDoToken(authz, "ai_routers", requestId);
  if (cap) return cap;
  const authUserId = actor.type === "user" ? actor.id : null;

  let rawBody: unknown;
  try {
    rawBody = await req.json();
  } catch {
    return fail("invalid_request", t("Invalid JSON body."), 400, { requestId });
  }

  const parsed = membersPutSchema.safeParse(rawBody);
  if (!parsed.success) {
    return fail("validation_failed", t("Invalid fields."), 422, {
      requestId,
      details: parsed.error.flatten(),
    });
  }
  const { members } = parsed.data;

  let db: PoolClient | undefined;
  // #2624: a query that hits the query_timeout rejects the promise WITHOUT destroying the
  // socket (pg 8.23, fora do modo pipeline).
  let transactionError: Error | undefined;
  try {
    if (process.env.SUPABASE_DB_URL) {
      db = await getRequestPool().connect();
      await db.query("begin");
      await writeRouterMembers(db, organizationId, id, members, "replace");
      await db.query("commit");
    } else {
      await replaceRouterMembersHttp(createAdminClient(), organizationId, id, members);
    }
  } catch (error) {
    // Marked BEFORE the rollback: if the rollback itself blows up, the client still
    // exits with an error and pg-pool discards it (release(err) → _remove → client.end()).
    transactionError = error instanceof Error ? error : new Error(String(error));
    if (db) await db.query("rollback");
    const message = error instanceof Error ? error.message : "";
    const code = (error as { code?: string }).code;
    if (message === "router_not_found")
      return fail("not_found", t("Router not found."), 404, { requestId });
    if (message === "member_agent_not_found")
      return fail("validation_failed", t("One of the agents doesn't exist in this organization."), 422, {
        requestId,
      });
    if (message === "member_flow_not_found")
      return fail(
        "validation_failed",
        t("The chosen support flow doesn't exist in this organization."),
        422,
        { requestId },
      );
    // The composite FKs from 0542 refuse a pipeline/stage from another company (or already
    // deleted).
    if (code === "23503")
      return fail(
        "validation_failed",
        t("The destination pipeline or stage doesn't exist in this organization."),
        422,
        { requestId },
      );
    if (message === "duplicate_intent_name" || code === "23505")
      return fail(
        "duplicate_intent_name",
        t("Two intents can't have the same name in the router."),
        409,
        { requestId },
      );
    return fail("internal_error", "Error saving router members.", 500, { requestId });
  } finally {
    db?.release(transactionError);
  }

  void audit({
    action: "ai.router_members_updated",
    actorUserId: authUserId,
    actorApiTokenId: authz.apiTokenId ?? null,
    organizationId,
    resourceType: "ai_router",
    resourceId: id,
    requestId,
    metadata: { count: members.length },
  });

  return ok({ count: members.length }, { requestId });
}
