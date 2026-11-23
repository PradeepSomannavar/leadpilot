/**
 * GET /api/v1/contacts/[id]/hierarquia-do-anuncio — the name of the campaign,
 * ad set, and ad that brought in this contact.
 */
import { randomUUID } from "node:crypto";
import { type NextRequest } from "next/server";

import { ok, fail } from "@/lib/api/wrappers";
import { resolverHierarquiaDoContato } from "@/lib/plataformas-de-anuncio/hierarquia-do-contato";
import { createAdminClient } from "@/lib/supabase/admin";
import { createClient } from "@/lib/supabase/server";

export const dynamic = "force-dynamic";

/** The response when there is nothing to resolve — never an error. */
const EMPTY_RESPONSE = { ad_name: null, adset_name: null, campaign_name: null };

export async function GET(
  _req: NextRequest,
  ctx: { params: Promise<{ id: string }> },
): Promise<Response> {
  const requestId = randomUUID();
  const { id: contactId } = await ctx.params;

  const supabase = await createClient();
  const {
    data: { user },
    error: authErr,
  } = await supabase.auth.getUser();
  if (authErr || !user) {
    return fail("unauthenticated", "Auth required.", 401, { requestId });
  }

  const { data: contact, error: contactError } = await supabase
    .from("contacts")
    .select("organization_id, source_metadata, is_anonymized")
    .eq("id", contactId)
    .maybeSingle();
  if (contactError) return fail("internal_error", contactError.message, 500, { requestId });
  if (!contact) return fail("not_found", "Contact not found.", 404, { requestId });

  // Anonymized contacts do not trigger a new platform query: their record
  // exists to prove deletion, not to enrich the profile.
  if (contact.is_anonymized) return ok(EMPTY_RESPONSE, { requestId });

  const meta =
    contact.source_metadata && typeof contact.source_metadata === "object"
      ? (contact.source_metadata as Record<string, unknown>)
      : {};
  const adId = typeof meta.ad_id === "string" && meta.ad_id.trim() !== "" ? meta.ad_id.trim() : null;

  // Without an ad ID there is nothing to ask. Return 200 with nulls, not 404:
  // "this contact did not come from an ad" is an answer, not a failure.
  if (!adId) return ok(EMPTY_RESPONSE, { requestId });

  const h = await resolverHierarquiaDoContato(
    createAdminClient(),
    contact.organization_id,
    adId,
  );

  return ok(
    h
      ? { ad_name: h.adName, adset_name: h.adsetName, campaign_name: h.campaignName }
      : EMPTY_RESPONSE,
    { requestId },
  );
}
