/**
 * GET/POST /api/v1/tags/vocabulario — the active organization's tag vocabulary
 * and its missing operations (issue #852, slice S4; color: #1271, S6).
 */
import { randomUUID } from "node:crypto";
import { tagsPageQuerySchema, tagsPageResultSchema } from "@/lib/schemas/tags";
import type { NextRequest } from "next/server";

import { ok, fail } from "@/lib/api/wrappers";
import { audit } from "@/lib/audit";
import { requireRole } from "@/lib/auth/require-role";
import { isMfaOutstanding } from "@/lib/auth/server";
import { requireSupportWrite } from "@/lib/impersonate/support";
import { vocabularioDeTagsSchema, type LinhaDeVocabulario } from "@/lib/schemas/tags";
import { createClient } from "@/lib/supabase/server";

export const dynamic = "force-dynamic";

export async function GET(req: NextRequest): Promise<Response> {
  const requestId = randomUUID();
  const auth = await requireRole("manager", { requestId, resource: "settings_tags" });
  if (!auth.ok) return auth.response;
  if (await isMfaOutstanding())
    return fail("mfa_required", "Confirm two-step verification.", 403, { requestId });

  if (req.nextUrl.searchParams.has("page") || req.nextUrl.searchParams.has("busca")) {
    const parsed = tagsPageQuerySchema.safeParse({
      page: req.nextUrl.searchParams.get("page") ?? undefined,
      busca: req.nextUrl.searchParams.get("busca") ?? undefined,
    });
    if (!parsed.success) return fail("validation_failed", "Check the search and the page.", 422, { requestId });
    const db = await createClient();
    const { data, error } = await db.rpc("fn_vocabulario_de_tags_pagina", {
      p_org: auth.org.orgId, p_busca: parsed.data.busca,
      p_offset: (parsed.data.page - 1) * 100, p_limit: 100,
    });
    const page = tagsPageResultSchema.safeParse(data);
    if (error || !page.success) return fail("internal_error", "Couldn't load the tags.", 500, { requestId });
    return ok(page.data.items, { requestId, meta: { total: page.data.total, page: parsed.data.page, per_page: 100 } });
  }

  const db = await createClient();
  // SESSION client: the function is `security invoker`, so RLS and the session's
  // `p_org` scope the organization — asking for another tenant's does not …
  const { data, error } = await db.rpc("fn_vocabulario_de_tags", {
    p_org: auth.org.orgId,
  });
  if (error) return fail("internal_error", "Couldn't load the tags.", 500, { requestId });

  const tags = (data ?? []) as LinhaDeVocabulario[];
  return ok(tags, {
    requestId,
    meta: {
      total: tags.length,
      // How many tags the UI cannot silently rename: each represents
      // an agent that will still write that name tomorrow.
      em_regras: tags.filter((t) => t.em_regras > 0).length,
    },
  });
}

export async function POST(req: NextRequest): Promise<Response> {
  const denied = await requireSupportWrite();
  if (denied) return denied;
  const requestId = randomUUID();
  // ⚠️ NO `allowPlatformAdmin`. The write gate is in the FUNCTION
  // (`fn_role_at_least(p_org, 'manager')`, which does not recognize platform admins), and …
  const auth = await requireRole("manager", { requestId, resource: "settings_tags" });
  if (!auth.ok) return auth.response;
  if (await isMfaOutstanding())
    return fail("mfa_required", "Confirm two-step verification.", 403, { requestId });

  const parsed = vocabularioDeTagsSchema.safeParse(await req.json().catch(() => null));
  if (!parsed.success) {
    return fail("validation_failed", "Check the tag, the new name, and the color.", 422, {
      requestId,
      details: parsed.error.issues.map((i) => ({ path: i.path.join("."), message: i.message })),
    });
  }
  const { acao: tagAction, tag, destino: destination, cor: color } = parsed.data;

  const db = await createClient();
  // #2855 — with pagination, the merge destination is typed rather than picked
  // from a list. The function rejects only an empty destination:
  if (tagAction === "juntar" && destination) {
    const { data: matches, error: fetchingError } = await db.rpc("fn_vocabulario_de_tags_pagina", {
      p_org: auth.org.orgId,
      p_busca: destination.trim(),
      p_offset: 0,
      p_limit: 200,
    });
    const pageNumber = tagsPageResultSchema.safeParse(matches);
    if (fetchingError || !pageNumber.success)
      return fail("internal_error", "The operation couldn't be completed.", 500, { requestId });
    const key = destination.trim().toLowerCase();
    if (!pageNumber.data.items.some((row) => row.tag.trim().toLowerCase() === key))
      return fail("destino_inexistente", "The destination tag doesn't exist in this organization.", 422, { requestId });
  }

  // One call. Renaming the tag and replacing its name in the `add_tag` and
  // `remove_tag` rules happen in the SAME transaction, preventing the state the issue …
  const { data, error } = await db.rpc("fn_vocabulario_de_tags_operar", {
    p_org: auth.org.orgId,
    p_acao: tagAction,
    p_tag: tag,
    p_destino: destination ?? null,
    p_cor: color ?? null,
  });
  if (error) {
    if (error.code === "42501")
      return fail("forbidden", "This session can't change the organization's tags.", 403, { requestId });
    if (error.code === "22023")
      return fail("validation_failed", "Check the tag, the new name, and the color.", 422, { requestId });
    return fail("internal_error", "The operation couldn't be completed.", 500, { requestId });
  }

  const result = (data ?? {}) as Record<string, unknown>;
  void audit({
    action: "tag_vocabulary.changed",
    actorUserId: auth.user.id,
    organizationId: auth.org.orgId,
    resourceType: "organization",
    resourceId: auth.org.orgId,
    requestId,
    metadata: { acao: tagAction, tag, destino: destination ?? null, cor: color ?? null, ...result },
  });
  return ok(result, { requestId });
}
