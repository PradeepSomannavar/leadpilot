import { randomUUID } from "node:crypto";
import { seAgenciasDesligado } from "@/lib/agencias/modulo";
import { cookies } from "next/headers";
import { createClient } from "@/lib/supabase/server";
import { cookieSecure } from "@/lib/supabase/cookie-secure";
import { ok, fail } from "@/lib/api/wrappers";
import { audit } from "@/lib/audit";
import { invalidarSessao, invalidarUsuario, sessaoDosCookies } from "@/lib/auth/cache-curto";
/** Ending the session requires owning it, even after revocation. */
export async function POST() {
  const requestId = randomUUID();
  const disabled = await seAgenciasDesligado(requestId);
  if (disabled) return disabled;
  const db = await createClient();
  const {
    data: { user },
  } = await db.auth.getUser();
  if (!user) return fail("unauthenticated", "Sign in again.", 401, { requestId });
  const { data, error } = await db.rpc("fn_agencia_encerrar_sessao");
  if (error)
    return fail("upstream_unavailable", "Couldn't end access to the client.", 503, {
      requestId,
    });
  const store = await cookies();
  // Invalidate the cached positive context before returning to the agency too.
  // Per-user invalidation works across the route and page runtimes;
  invalidarUsuario(user.id);
  const currentSession = sessaoDosCookies(store.getAll());
  if (currentSession) invalidarSessao(currentSession.chave);
  if (data?.id) {
    store.set("active_org", data.agencia_id, {
      httpOnly: true,
      secure: cookieSecure(),
      sameSite: "strict",
      path: "/",
      maxAge: 60 * 60 * 24 * 30,
    });
    await audit({
      action: "agency.session_ended",
      actorUserId: user.id,
      organizationId: data.organization_id,
      resourceType: "organization",
      resourceId: data.organization_id,
      requestId,
      metadata: { agency_id: data.agencia_id, session_id: data.id },
    });
  }
  return ok({ redirect_url: "/app/settings/organizacoes" }, { requestId });
}
