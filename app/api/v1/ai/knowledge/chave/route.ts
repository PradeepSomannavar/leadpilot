/** GET /api/v1/ai/knowledge/chave — a base de conhecimento consegue indexar? */

import { randomUUID } from "node:crypto";
import { ok, fail } from "@/lib/api/wrappers";
import { requireRole } from "@/lib/auth/require-role";
import { createClient } from "@/lib/supabase/server";
import { montarEstadoDaChave } from "@/lib/ai/embeddings/estado";

export const dynamic = "force-dynamic";

export async function GET(): Promise<Response> {
  const requestId = randomUUID();

  const authz = await requireRole("manager", { requestId, resource: "ai_knowledge" });
  if (!authz.ok) return authz.response;
  const { org: activeOrg } = authz;

  const estado = await montarEstadoDaChave(await createClient(), activeOrg.orgId);

  return ok(
    {
      ...estado,
      // Compatibilidade com clientes da rota anterior.
      credenciais_openai: estado.credenciais_embedding.filter((c) => c.provider === "openai"),
    },
    { requestId },
  );
}
