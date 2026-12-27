/** GET /api/v1/lgpd/requests/[id]/certificate — the request certificate for the data subject. */
import { randomUUID } from "node:crypto";
import type { NextRequest } from "next/server";

import { ok, fail } from "@/lib/api/wrappers";
import { requireRole } from "@/lib/auth/require-role";
import { CERTIFICATE_BUCKET } from "@/lib/lgpd/issue-certificate";
import { createAdminClient } from "@/lib/supabase/admin";

/** Signed URL lifetime: long enough to download, not to archive. */
const EXPIRA_EM_SEGUNDOS = 900;

interface StoredCertificate {
  path?: unknown;
  codigo?: unknown;
  codigo_curto?: unknown;
  algoritmo?: unknown;
  sha256?: unknown;
  emitido_em?: unknown;
  erro?: unknown;
}

export async function GET(
  req: NextRequest,
  { params }: { params: Promise<{ id: string }> },
): Promise<Response> {
  const { id } = await params;
  const requestId = randomUUID();

  // `permiteOrgSuspensa`: a suspended organization never blocks LGPD (spec §1.3 —
  // the data subject requests their own data; the contract is suspended, not the right).
  const authz = await requireRole("admin", {
    requestId,
    resource: "lgpd_requests",
    permiteOrgSuspensa: true,
  });
  if (!authz.ok) return authz.response;
  const orgId = authz.org?.orgId;
  if (!orgId) return fail("no_active_org", "No active organization.", 403, { requestId });

  const admin = createAdminClient();
  const { data: requestRow, error } = await admin
    .from("lgpd_requests")
    .select("id, status, result")
    .eq("organization_id", orgId)
    .eq("id", id)
    .maybeSingle();

  if (error) return fail("internal_error", error.message, 500, { requestId });
  if (!requestRow) return fail("not_found", "Request not found.", 404, { requestId });

  const result =
    typeof requestRow.result === "object" && requestRow.result !== null
      ? (requestRow.result as { atestado?: StoredCertificate })
      : {};
  const atestado = result.atestado;

  if (!atestado || typeof atestado.path !== "string") {
    return fail(
      "atestado_ausente",
      atestado && typeof atestado.erro === "string"
        ? `The certificate wasn't issued: ${atestado.erro}`
        : "This request doesn't have an issued certificate yet.",
      404,
      { requestId, details: { status: requestRow.status } },
    );
  }

  const { data: signed, error: signingError } = await admin.storage
    .from(CERTIFICATE_BUCKET)
    .createSignedUrl(atestado.path, EXPIRA_EM_SEGUNDOS);

  if (signingError || !signed?.signedUrl) {
    return fail("internal_error", signingError?.message ?? "couldn't sign the URL", 500, {
      requestId,
    });
  }

  return ok(
    {
      request_id: id,
      url: signed.signedUrl,
      expira_em_segundos: EXPIRA_EM_SEGUNDOS,
      codigo: typeof atestado.codigo_curto === "string" ? atestado.codigo_curto : null,
      algoritmo: typeof atestado.algoritmo === "string" ? atestado.algoritmo : null,
      sha256: typeof atestado.sha256 === "string" ? atestado.sha256 : null,
      emitido_em: typeof atestado.emitido_em === "string" ? atestado.emitido_em : null,
    },
    { requestId },
  );
}
