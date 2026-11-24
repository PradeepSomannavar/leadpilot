import { requireSupportWrite } from "@/lib/impersonate/support";
/** POST /api/v1/ai/knowledge/reindex-all */
import { randomUUID } from "node:crypto";

import { enfileirarTodosOsMateriais } from "@/lib/ai/knowledge/reprepara-tudo";
import { fail, ok } from "@/lib/api/wrappers";
import { audit } from "@/lib/audit";
import { requireRole } from "@/lib/auth/require-role";
import { logger } from "@/lib/logger";
import { createAdminClient } from "@/lib/supabase/admin";
import { createClient } from "@/lib/supabase/server";

export const dynamic = "force-dynamic";

export async function POST(): Promise<Response> {
  const supportDenied = await requireSupportWrite();
  if (supportDenied) return supportDenied;

  const requestId = randomUUID();
  const authz = await requireRole("manager", { requestId, resource: "ai_knowledge" });
  if (!authz.ok) return authz.response;
  const { org, user } = authz;

  // RLS via the user-scoped client; the organization filter is explicit and the source
  // is the session — never the body.
  let queue;
  try {
    queue = await enfileirarTodosOsMateriais({
      leitura: await createClient(),
      admin: createAdminClient(),
      organizationId: org.orgId,
      requestId,
      motivo: "manual_reindex_all",
    });
  } catch (err) {
    logger.error("[ai-knowledge-reindex-all] falha ao listar os materiais", {
      error: err instanceof Error ? err.message : String(err),
      requestId,
    });
    return fail("internal_error", "Error listing the materials.", 500, { requestId });
  }

  if (queue.total > 0) {
    void audit({
      action: "ai.knowledge_reindex_all",
      actorUserId: user.id,
      organizationId: org.orgId,
      resourceType: "ai_knowledge_source",
      requestId,
      metadata: { ...queue },
    });
  }

  return ok(queue, { requestId });
}
