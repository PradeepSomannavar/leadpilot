import { randomUUID } from "node:crypto";
import { seAgenciasDesligado } from "@/lib/agencias/modulo";
import { z } from "zod";
import { type NextRequest } from "next/server";
import { requireAgencia } from "@/lib/agencias/require-agencia";
import { requireSupportWrite } from "@/lib/impersonate/support";
import { ok, fail } from "@/lib/api/wrappers";
import { audit } from "@/lib/audit";
import { invalidarUsuario } from "@/lib/auth/cache-curto";
export async function POST(_req: NextRequest, { params }: { params: Promise<{ id: string }> }) {
  const requestId = randomUUID();
  const disabled = await seAgenciasDesligado(requestId);
  if (disabled) return disabled;
  const id = z
    .string()
    .uuid()
    .safeParse((await params).id);
  if (!id.success) return fail("validation_error", "Invalid organization.", 422, { requestId });
  const clientId = id.data;
  const denied = await requireSupportWrite();
  if (denied) return denied;
  const auth = await requireAgencia(requestId);
  if (!auth.ok) return auth.response;
  const { data, error } = await auth.db.rpc("fn_agencia_abrir_cliente", {
    p_agencia: auth.org.orgId,
    p_cliente: clientId,
  });
  if (error)
    return fail(
      "forbidden",
      "Couldn't open this client. Check the link, the status and your authorization.",
      403,
      { requestId },
    );
  // The agency page just cached the absence of a support session in the
  // short-lived cache. Invalidate it before navigating to the client:
  invalidarUsuario(auth.user.id);
  await audit({
    action: "agency.session_started",
    actorUserId: auth.user.id,
    organizationId: clientId,
    resourceType: "organization",
    resourceId: clientId,
    requestId,
    metadata: { agency_id: auth.org.orgId, session_id: data },
  });
  return ok({ redirect_url: "/app/inbox" }, { requestId });
}
