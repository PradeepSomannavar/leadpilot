/** GET /api/v1/contacts/[id]/compras — the contact's "Latest purchases" (#3179). */
import { randomUUID } from "node:crypto";
import { type NextRequest } from "next/server";

import { createClient } from "@/lib/supabase/server";
import { ok, fail } from "@/lib/api/wrappers";
import { montarCompras, type LeadGanhoRow } from "@/lib/leads/compras-do-contato";
import { camposDeCompraDaInterface } from "@/lib/navigation/interface";

export const dynamic = "force-dynamic";

/** The pipeline embed provides the LABELS for the selected fields (column titles). */
const PURCHASE_COLS =
  "id, title, status, value_cents, recurring_value_cents, recurring_period, recurring_months, currency, closed_at, pipeline_id, custom_fields, crm_pipelines(settings)";

/** The list window covers enough customer service history without pagination. */
const LIMIT = 20;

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

  // RLS already limits what this user can see. The organization comes from the
  // contact ROW (never the body) and is filtered explicitly, as in crm-summary.
  const { data: contactScope, error: scopeError } = await supabase
    .from("contacts")
    .select("organization_id")
    .eq("id", contactId)
    .maybeSingle();
  if (scopeError) return fail("internal_error", scopeError.message, 500, { requestId });
  if (!contactScope) return fail("not_found", "Contact not found.", 404, { requestId });

  const { data: org, error: orgError } = await supabase
    .from("organizations")
    .select("interface_settings")
    .eq("id", contactScope.organization_id)
    .maybeSingle();
  if (orgError) return fail("internal_error", orgError.message, 500, { requestId });
  const fieldKeys = camposDeCompraDaInterface(org?.interface_settings);

  const { data, error } = await supabase
    .from("crm_leads")
    .select(PURCHASE_COLS)
    .eq("contact_id", contactId)
    .eq("organization_id", contactScope.organization_id)
    .eq("status", "won")
    .not("closed_at", "is", null)
    .order("closed_at", { ascending: false })
    .limit(LIMIT);

  // PROPAGATE the failure: swallowing it would return an empty list to the client,
  // and "the customer bought nothing" is a claim about the business, not the read.
  if (error) return fail("internal_error", error.message, 500, { requestId });

  const purchases = montarCompras((data ?? []) as unknown as LeadGanhoRow[], fieldKeys);
  return ok({ compras: purchases }, { requestId });
}
