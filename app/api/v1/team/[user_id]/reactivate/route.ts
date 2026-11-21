import { requireSupportWrite } from "@/lib/impersonate/support";
/** POST /api/v1/team/[user_id]/reactivate — devolve o acesso de um membro revogado. */
import { randomUUID } from "node:crypto";
import type { NextRequest } from "next/server";

import { ok, fail } from "@/lib/api/wrappers";
import { audit } from "@/lib/audit";
import { invalidarUsuario } from "@/lib/auth/cache-curto";
import { requireRole } from "@/lib/auth/require-role";
import { traduzirLimiteDoPlano } from "@/lib/cobranca/limites";
import { createClient } from "@/lib/supabase/server";
import { traduzir } from "@/lib/i18n/dicionario";

export const dynamic = "force-dynamic";

export async function POST(
  _req: NextRequest,
  ctx: { params: Promise<{ user_id: string }> },
): Promise<Response> {
  const supportDenied = await requireSupportWrite();
  if (supportDenied) return supportDenied;

  const requestId = randomUUID();
  const { user_id: targetUserId } = await ctx.params;

  const authz = await requireRole("admin", { requestId, resource: "team" });
  if (!authz.ok) return authz.response;
  const t = (texto: string) => traduzir(texto, authz.user.idioma);
  const { user: authUser, org: activeOrg } = authz;

  const supabase = await createClient();

  const { data: target, error: fetchErr } = await supabase
    .from("user_organizations")
    .select("id, user_id, role, revoked_at")
    .eq("organization_id", activeOrg.orgId)
    .eq("user_id", targetUserId)
    .maybeSingle();
  if (fetchErr) return fail("internal_error", fetchErr.message, 500, { requestId });
  if (!target) return fail("not_found", t("Member not found."), 404, { requestId });

  // Idempotente, na mesma forma que `revoke` usa para o caso simétrico: dois
  // cliques seguidos não podem virar erro na cara de quem administra.
  if (!target.revoked_at) {
    return ok({ user_id: targetUserId, already_active: true }, { requestId });
  }

  // #3696: derrubar o snapshot ANTES da escrita fecha a janela em que uma tela
  // que atualiza "ao vivo" (evento → `router.refresh`) pede o valor velho no …
  invalidarUsuario(targetUserId);

  const nowIso = new Date().toISOString();
  const { error: updErr } = await supabase
    .from("user_organizations")
    .update({ revoked_at: null, updated_at: nowIso })
    .eq("id", target.id);
  if (updErr) {
    // O gatilho de assentos do plano (spec cobrança §5) recusa com PT402 quando
    // devolver esta pessoa passaria do teto — é instrução para quem clicou.
    const limite = traduzirLimiteDoPlano(updErr, authz.user.idioma);
    if (limite) return fail(limite.code, limite.message, 409, { requestId, details: limite.details });
    return fail("internal_error", updErr.message, 500, { requestId });
  }

  // #3696: o vínculo voltou a valer agora — o snapshot em cache desta pessoa
  // (que dizia "sem organização") precisa cair junto.
  invalidarUsuario(targetUserId);

  await audit({
    action: "member.reactivated",
    actorUserId: authUser.id,
    organizationId: activeOrg.orgId,
    resourceType: "membership",
    resourceId: target.id,
    requestId,
    metadata: { target_user_id: targetUserId, restored_role: target.role },
  });

  return ok({ user_id: targetUserId, reactivated_at: nowIso }, { requestId });
}
