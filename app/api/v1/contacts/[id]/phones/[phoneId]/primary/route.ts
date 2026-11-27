/** POST /api/v1/contacts/[id]/phones/[phoneId]/primary — "Make primary" (Spec 31, B2, item 6). */
import { randomUUID } from "node:crypto";
import type { NextRequest } from "next/server";

import { ApiError } from "@/lib/api/types";
import { fail, ok } from "@/lib/api/wrappers";
import { requireRole } from "@/lib/auth/require-role";
import { requireSupportWrite } from "@/lib/impersonate/support";
import { createClient } from "@/lib/supabase/server";

import { ehUuid, tornarTelefonePrincipal } from "../../_handler";

export const dynamic = "force-dynamic";

type Context = { params: Promise<{ id: string; phoneId: string }> };

export async function POST(_req: NextRequest, ctx: Context): Promise<Response> {
  const supportDenied = await requireSupportWrite();
  if (supportDenied) return supportDenied;

  const requestId = randomUUID();
  const { id, phoneId } = await ctx.params;

  const authz = await requireRole("agent", { requestId, resource: "contacts" });
  if (!authz.ok) return authz.response;
  const user = authz.user;
  const activeOrg = authz.org;

  if (!ehUuid(id) || !ehUuid(phoneId)) {
    return fail("not_found", "Phone number not found on this profile.", 404, { requestId });
  }

  const supabase = await createClient();
  try {
    await tornarTelefonePrincipal(
      {
        supabase,
        organizationId: activeOrg.orgId,
        contactId: id,
        actorUserId: user.id,
        requestId,
        idioma: user.idioma,
      },
      phoneId,
    );
    // The promoted extra no longer exists as an extra (it became the primary number, with no
    // separate ID); to get the record's data, read the contact GET route again.
    return ok({ contact_id: id, promoted: true }, { requestId });
  } catch (err) {
    if (err instanceof ApiError) {
      return fail(err.code, err.message, err.status, { requestId });
    }
    throw err;
  }
}
