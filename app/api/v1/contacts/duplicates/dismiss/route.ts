/** POST /api/v1/contacts/duplicates/dismiss — "These are not the same company" (Spec 31, PR A). */
import { randomUUID } from "node:crypto";
import { type NextRequest } from "next/server";

import { getRequestPool } from "@/lib/agent-engine/db/request-pool";
import { ApiError } from "@/lib/api/types";
import { ok, fail } from "@/lib/api/wrappers";
import { audit } from "@/lib/audit";
import { requireRole } from "@/lib/auth/require-role";
import { dispensarParDeContatos } from "@/lib/contacts/dispensar-par";
import { contactsDismissDuplicateSchema, validateRequest } from "@/lib/schemas";
import { requireSupportWrite } from "@/lib/impersonate/support";

export const dynamic = "force-dynamic";

export async function POST(req: NextRequest): Promise<Response> {
  const supportDenied = await requireSupportWrite();
  if (supportDenied) return supportDenied;

  const requestId = randomUUID();

  const authz = await requireRole("manager", { requestId, resource: "contact" });
  if (!authz.ok) return authz.response;
  const { user, org } = authz;

  let input;
  try {
    input = await validateRequest(contactsDismissDuplicateSchema, req);
  } catch (err) {
    if (err instanceof ApiError) {
      return fail(err.code, err.message, err.status, {
        details: err.details as Record<string, unknown> | undefined,
        requestId,
      });
    }
    throw err;
  }

  // Without a direct database (`SUPABASE_DB_URL` missing) or if the transaction fails, the
  // response keeps the `{error}` envelope with `requestId` — never Next's raw 500.
  let result: Awaited<ReturnType<typeof dispensarParDeContatos>>;
  try {
    result = await dispensarParDeContatos(getRequestPool(), {
      organizationId: org.orgId,
      contactIds: input.contact_ids as [string, string],
      userId: user.id,
    });
  } catch {
    return fail("internal_error", "We couldn't dismiss the suggestion right now.", 500, { requestId });
  }

  if (!result.ok) {
    if (result.motivo === "nao_encontrado") {
      return fail(
        "not_found",
        "One of the contacts isn't available — it may have been anonymized or already merged into another.",
        404,
        { requestId },
      );
    }
    return fail(
      "not_dismissable",
      "Same phone, same email, same tax ID (CPF) or the same WhatsApp account can't be dismissed: merge the records.",
      422,
      { requestId },
    );
  }

  // Audit only when there was an effect: dismissing an already dismissed pair again
  // changes nothing, and an audit row for each repeated click would be noise.
  if (result.criada) {
    const [firstId] = result.candidatos;
    await audit({
      action: "contact.duplicate_dismissed",
      actorUserId: user.id,
      organizationId: org.orgId,
      resourceType: "contact",
      resourceId: firstId,
      requestId,
      metadata: { candidates: result.candidatos },
    });
  }

  return ok(
    { candidates: result.candidatos, criada: result.criada },
    { requestId, status: result.criada ? 201 : 200 },
  );
}
