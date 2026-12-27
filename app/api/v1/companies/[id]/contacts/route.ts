import { type NextRequest } from "next/server";

import { requireRole } from "@/lib/auth/require-role";
import {
  companyContactBody,
  createCompanyContactHandler,
  type CompanyContactInput,
} from "@/lib/crm-b2b/company-contact-handler";
import {
  ctxFromAuthz,
  handleRouteError,
  ok,
  requestIdOf,
  ifB2bModuleDisabled,
} from "@/lib/crm-b2b/route-helpers";
import { requireSupportWrite } from "@/lib/impersonate/support";
import { organizationProfile } from "@/lib/legal/country-profile";
import { contactCreateSchemaForCountry } from "@/lib/schemas";
import { createClient } from "@/lib/supabase/server";

export const dynamic = "force-dynamic";

type Ctx = { params: Promise<{ id: string }> };

/**
 * POST /api/v1/companies/:id/contacts — creates a person and a contact and links both
 * to the company in one call. Minimum role: `agent`.
 */
export async function POST(req: NextRequest, { params }: Ctx): Promise<Response> {
  const requestId = requestIdOf(req);
  const disabled = await ifB2bModuleDisabled(requestId);
  if (disabled) return disabled;
  const supportDenied = await requireSupportWrite();
  if (supportDenied) return supportDenied;
  const authz = await requireRole("agent", { requestId, resource: "companies" });
  if (!authz.ok) return authz.response;
  const { id } = await params;

  try {
    const supabase = await createClient();
    // Apply phone rules for the organization's COUNTRY, never one from the request body.
    const perfil = await organizationProfile(supabase, authz.org.orgId);
    const phone = contactCreateSchemaForCountry(perfil).shape.phone_number;
    const body = companyContactBody(phone).parse(await req.json()) as CompanyContactInput;
    const data = await createCompanyContactHandler(
      supabase,
      ctxFromAuthz(authz, requestId),
      authz.user.id,
      id,
      body,
    );
    return ok(data, { requestId, status: 201 });
  } catch (e) {
    return handleRouteError(e, requestId);
  }
}
