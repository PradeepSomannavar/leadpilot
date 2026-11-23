/** GET /api/v1/contacts/{id}/avatar — serve the contact's profile photo. */
import { randomUUID } from "node:crypto";
import type { NextRequest } from "next/server";

import { resolveAuthDual, tetoDeEscritaDoToken } from "@/lib/api/auth-dual";
import { comIdDaRequisicao, fail } from "@/lib/api/wrappers";
import { loadAuthUser } from "@/lib/auth/server";
import { orgAtivaDaApi } from "@/lib/auth/require-role";
import { createClient } from "@/lib/supabase/server";
import { extractBearer } from "@/lib/mcp/auth";
import { createAdminClient } from "@/lib/supabase/admin";

export const dynamic = "force-dynamic";

/** Lifetime of the signed URL. Intentionally short: if leaked, it expires quickly. */
const SIGNED_TTL_SECONDS = 300;

/** How long the browser caches the redirect. */
const BROWSER_CACHE_SECONDS = 240;

export async function GET(
  req: NextRequest,
  ctx: { params: Promise<{ id: string }> },
): Promise<Response> {
  const requestId = randomUUID();
  const { id } = await ctx.params;

  // Door (b) — server. Only requests with a Bearer in `authorization` enter here:
  let orgId: string;
  let browserSession = false;
  if (extractBearer(req.headers.get("authorization"))) {
    const authz = await resolveAuthDual(req, {
      requestId,
      resource: "contacts",
      role: "viewer",
      scope: "contacts:read",
    });
    if (!authz.ok) return authz.response;
    // This route is in PUBLIC_PATHS, so there is no upstream rate limit:
    // anything not counted here is not counted anywhere.
    const rateLimitResponse = await tetoDeEscritaDoToken(authz, "contacts", requestId);
    if (rateLimitResponse) return rateLimitResponse;
    orgId = authz.organizationId;
  } else {
    // Door (a) — browser: loadAuthUser + active organization, ALWAYS the route's
    // existing path, with no new behavior.
    const authUser = await loadAuthUser();
    const activeOrganizationResult = await orgAtivaDaApi(authUser, requestId);
    if (!activeOrganizationResult.ok) return activeOrganizationResult.response;
    const activeOrg = activeOrganizationResult.org;
    if (!activeOrg) {
      return fail("no_active_org", "No active organization.", 403, { requestId });
    }
    orgId = activeOrg.orgId;
    browserSession = true;
  }

  // The human session respects the RLS boundary; Bearer retains the
  // already-verified contacts:read scope and the token row's organization.
  if (browserSession) {
    const session = await createClient();
    const { data: visible, error: scopeError } = await session
      .from("contacts")
      .select("id")
      .eq("organization_id", orgId)
      .eq("id", id)
      .maybeSingle();
    if (scopeError)
      return fail("internal_error", "Couldn't check the contact.", 500, { requestId });
    if (!visible) return comIdDaRequisicao(new Response(null, { status: 404 }), requestId);
  }
  const admin = createAdminClient();
  // Service role bypasses RLS: the organization_id filter is mandatory and comes
  // from the session or the TOKEN ROW, never from the path (CLAUDE.md doctrine).
  const { data: contact } = await admin
    .from("contacts")
    .select("avatar_storage_path, is_anonymized")
    .eq("id", id)
    .eq("organization_id", orgId)
    .maybeSingle();

  const row = contact as { avatar_storage_path?: string | null; is_anonymized?: boolean } | null;
  if (!row?.avatar_storage_path || row.is_anonymized) {
    // 404, not an error: "no photo" is normal for most contacts, and the
    // <AvatarFallback> with initials handles it.
    return comIdDaRequisicao(new Response(null, { status: 404 }), requestId);
  }

  const { data: signed, error } = await admin.storage
    .from("whatsapp-media")
    .createSignedUrl(row.avatar_storage_path, SIGNED_TTL_SECONDS);

  if (error || !signed?.signedUrl) {
    return comIdDaRequisicao(new Response(null, { status: 404 }), requestId);
  }

  // Response.redirect() returns immutable headers — Cache-Control cannot be
  // added afterward. That's why the 307 is built by hand.
  return comIdDaRequisicao(new Response(null, {
    status: 307,
    headers: {
      Location: signed.signedUrl,
      "Cache-Control": `private, max-age=${BROWSER_CACHE_SECONDS}`,
    },
  }), requestId);
}
