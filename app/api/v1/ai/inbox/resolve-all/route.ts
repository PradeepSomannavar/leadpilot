import { requireSupportWrite } from "@/lib/impersonate/support";
/** Épico Operação Visível (F1) — resolve de uma vez TODOS os avisos abertos da org. */
import { randomUUID } from "node:crypto";

import { ok, fail } from "@/lib/api/wrappers";
import { audit } from "@/lib/audit";
import { avisoVisivelPara, PAPEL_MINIMO_DA_CENTRAL } from "@/lib/ai/inbox-destino";
import { requireRole } from "@/lib/auth/require-role";
import { traduzir } from "@/lib/i18n/dicionario";
import { createAdminClient } from "@/lib/supabase/admin";

export const dynamic = "force-dynamic";

export async function POST(): Promise<Response> {
  const supportDenied = await requireSupportWrite();
  if (supportDenied) return supportDenied;

  const requestId = randomUUID();

  // Mesmo piso do aviso avulso (`agent` — spec 13 §4, viewer é read-only). O
  // lote é mais largo, mas não é mais destrutivo:
  const authz = await requireRole(PAPEL_MINIMO_DA_CENTRAL, { requestId, resource: "agent_inbox_items" });
  if (!authz.ok) return authz.response;
  const t = (texto: string) => traduzir(texto, authz.user.idioma);
  const { user: authUser, org } = authz;

  // Service role bypassa RLS: o filtro por organização é EXPLÍCITO e vem da org
  // ativa resolvida do cookie, nunca do corpo.
  const admin = createAdminClient();
  const { data, error } = await admin
    .from("agent_inbox_items")
    .update({ status: "resolved" })
    .eq("organization_id", org.orgId)
    // Só o que ESTA pessoa vê: o aviso pessoal do colega (0689) não é dela para resolver.
    .or(avisoVisivelPara(authUser.id))
    .eq("status", "open")
    .select("id");
  if (error) {
    return fail("internal_error", t("Failed to resolve notifications."), 500, { requestId });
  }

  const count = data?.length ?? 0;
  if (count > 0) {
    await audit({
      action: "ai.inbox_item_status_changed",
      actorUserId: authUser.id,
      organizationId: org.orgId,
      resourceType: "agent_inbox_items",
      resourceId: null,
      requestId,
      metadata: { status: "resolved", bulk: true, count },
    });
  }

  return ok({ resolved_count: count }, { requestId });
}
