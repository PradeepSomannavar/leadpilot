/** GET /api/v1/lgpd/requests/[id]/atestado — the request certificate for the data subject. */
import { randomUUID } from "node:crypto";
import type { NextRequest } from "next/server";

import { ok, fail } from "@/lib/api/wrappers";
import { requireRole } from "@/lib/auth/require-role";
import { BUCKET_DO_ATESTADO } from "@/lib/lgpd/emitir-atestado";
import { createAdminClient } from "@/lib/supabase/admin";

/** Signed URL lifetime: long enough to download, not to archive. */
const EXPIRES_IN_SECONDS = 900;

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
  const certificate = result.atestado;

  if (!certificate || typeof certificate.path !== "string") {
    return fail(
      "atestado_ausente",
      certificate && typeof certificate.erro === "string"
        ? `The certificate wasn't issued: ${certificate.erro}`
        : "This request doesn't have an issued certificate yet.",
      404,
      { requestId, details: { status: requestRow.status } },
    );
  }

  const { data: signed, error: signingError } = await admin.storage
    .from(BUCKET_DO_ATESTADO)
    .createSignedUrl(certificate.path, EXPIRES_IN_SECONDS);

  if (signingError || !signed?.signedUrl) {
    return fail("internal_error", signingError?.message ?? "couldn't sign the URL", 500, {
      requestId,
    });
  }

  return ok(
    {
      request_id: id,
      url: signed.signedUrl,
      expira_em_segundos: EXPIRES_IN_SECONDS,
      codigo: typeof certificate.codigo_curto === "string" ? certificate.codigo_curto : null,
      algoritmo: typeof certificate.algoritmo === "string" ? certificate.algoritmo : null,
      sha256: typeof certificate.sha256 === "string" ? certificate.sha256 : null,
      emitido_em: typeof certificate.emitido_em === "string" ? certificate.emitido_em : null,
    },
    { requestId },
  );
}
