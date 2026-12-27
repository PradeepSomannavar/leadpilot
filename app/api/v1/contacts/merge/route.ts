import { requireSupportWrite } from "@/lib/impersonate/support";
/** POST /api/v1/contacts/merge — combines two records for the SAME person into one. */
import { randomUUID } from "node:crypto";
import { type NextRequest } from "next/server";

import { ApiError } from "@/lib/api/types";
import { ok, fail } from "@/lib/api/wrappers";
import { audit } from "@/lib/audit";
import { requireRole } from "@/lib/auth/require-role";
import { contactsMergeSchema, validateRequest } from "@/lib/schemas";
import { createClient } from "@/lib/supabase/server";

export const dynamic = "force-dynamic";

/** Maps errors raised by the function to messages the operator needs to see. */
const MERGE_ERRORS: Record<string, { code: string; status: number; message: string }> = {
  insufficient_role: {
    code: "forbidden_role",
    status: 403,
    message: "Merging contacts requires the manager role or above.",
  },
  selecao_de_mesclagem_invalida: {
    code: "validation_failed",
    status: 422,
    message: "Invalid selection: choose a primary contact and at least one to merge in.",
  },
  secundario_repetido: {
    code: "validation_failed",
    status: 422,
    message: "The same contact appears twice in the selection.",
  },
  contato_principal_indisponivel: {
    code: "not_found",
    status: 404,
    message:
      "The primary contact isn't available — it may have been anonymized or already merged into another.",
  },
  contato_secundario_indisponivel: {
    code: "not_found",
    status: 404,
    message:
      "One of the selected contacts isn't available — it may have been anonymized or already merged into another.",
  },
};

interface MergeResult {
  contato_id: string;
  contatos_mesclados: string[];
  repontado: Record<string, number>;
  nao_repontado: Record<string, number>;
  atividades_emitidas: number;
}

export async function POST(req: NextRequest): Promise<Response> {
  const supportDenied = await requireSupportWrite();
  if (supportDenied) return supportDenied;

  const requestId = randomUUID();

  const authz = await requireRole("manager", { requestId, resource: "contact" });
  if (!authz.ok) return authz.response;
  const { user, org } = authz;

  let input;
  try {
    input = await validateRequest(contactsMergeSchema, req);
  } catch (err) {
    if (err instanceof ApiError) {
      return fail(err.code, err.message, err.status, {
        details: err.details as Record<string, unknown> | undefined,
        requestId,
      });
    }
    throw err;
  }

  const supabase = await createClient();
  const { data, error } = await supabase.rpc("fn_mesclar_contatos", {
    p_organization_id: org.orgId,
    p_contato_principal: input.primary_contact_id,
    p_contatos_secundarios: input.secondary_contact_ids,
  });

  if (error) {
    // Match by SUBSTRING, not equality. PostgREST returns the `raise` text as
    // `message`, but that contract belongs to a layer we don't control …
    const rawMessage = error.message ?? "";
    const errorKey = Object.keys(MERGE_ERRORS).find((k) => rawMessage.includes(k));
    const knownError = errorKey ? MERGE_ERRORS[errorKey] : undefined;
    if (knownError) {
      return fail(knownError.code, knownError.message, knownError.status, { requestId });
    }
    return fail("internal_error", error.message, 500, { requestId });
  }

  const result = data as unknown as MergeResult;

  // The audit trail ALWAYS EXISTS. Step 7 of the function can write to the
  // timeline only when the winning contact has a deal in the pipeline …
  await audit({
    action: "contact.merged",
    actorUserId: user.id,
    organizationId: org.orgId,
    resourceType: "contact",
    resourceId: input.primary_contact_id,
    requestId,
    metadata: {
      merged_contact_ids: input.secondary_contact_ids,
      repointed: result.repontado,
      // Include what was NOT repointed, not just what succeeded:
      not_repointed: result.nao_repontado,
      timeline_activities: result.atividades_emitidas,
    },
  });

  return ok(result, { requestId });
}
