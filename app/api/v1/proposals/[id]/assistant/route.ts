import { randomUUID } from "node:crypto";
import { type NextRequest } from "next/server";
import { z } from "zod";

import { ok, fail } from "@/lib/api/wrappers";
import { requireRole } from "@/lib/auth/require-role";
import { requireSupportWrite } from "@/lib/impersonate/support";
import { env } from "@/lib/env";
import { llmEdgeConfigFromEnv } from "@/lib/agent-engine/edge/llm/credentials";
import { LlmBudgetExceededError, LlmProviderUnknownError, LlmModelNotEnabledError } from "@/lib/agent-engine/edge/llm/run-model-call";
import { getSkillsPool } from "@/lib/ai/skills/db";
import { gerarMudancas, type EstadoDaProposta } from "@/lib/propostas/assistente";
import { createClient } from "@/lib/supabase/server";
import { translate } from "@/lib/i18n/dicionario";
import { sePropostasDesligadas } from "@/lib/propostas/porta";

export const dynamic = "force-dynamic";
const bodySchema = z.object({ instrucao: z.string().trim().min(1).max(500) });
type Ctx = { params: Promise<{ id: string }> };

export async function POST(req: NextRequest, ctx: Ctx): Promise<Response> {
  const supportDenied = await requireSupportWrite();
  if (supportDenied) return supportDenied;

  const requestId = randomUUID();
  const authz = await requireRole("agent", { requestId, resource: "crm_proposals" });
  if (!authz.ok) return authz.response;
  const disabledResponse = await sePropostasDesligadas(authz.org.orgId, requestId);
  if (disabledResponse) return disabledResponse;
  const t = (text: string) => translate(text, authz.user.idioma);
  const { id } = await ctx.params;

  const parsed = bodySchema.safeParse(await req.json().catch(() => null));
  if (!parsed.success) return fail("validation_failed", t("Invalid fields."), 422, { requestId });

  const supabase = await createClient();
  const { data: proposal } = await supabase
    .from("crm_proposals")
    .select("titulo, condicoes, valid_until, briefing_json, status, revision")
    .eq("organization_id", authz.org.orgId)
    .eq("id", id)
    .maybeSingle();
  if (!proposal) return fail("not_found", t("Proposal not found."), 404, { requestId });
  if (proposal.status !== "rascunho") {
    return fail("proposal_context_stale", t("Only a draft can be adjusted."), 409, { requestId });
  }

  const { data: items } = await supabase
    .from("crm_proposal_items")
    .select("id, product_id, descricao, quantidade, preco_unitario_cents, desconto_cents, position")
    .eq("organization_id", authz.org.orgId)
    .eq("proposal_id", id)
    .order("position");

  const briefing =
    proposal.briefing_json && typeof proposal.briefing_json === "object" && !Array.isArray(proposal.briefing_json)
      ? (proposal.briefing_json as Record<string, unknown>)
      : {};

  const state: EstadoDaProposta = {
    titulo: proposal.titulo,
    condicoes: proposal.condicoes,
    valid_until: proposal.valid_until,
    briefing,
    itens: items ?? [],
  };

  try {
    const result = await gerarMudancas({
      instrucao: parsed.data.instrucao,
      estado: state,
      pool: getSkillsPool(),
      cfg: llmEdgeConfigFromEnv(env),
      tenantId: authz.org.orgId,
    });
    return ok({ disponivel: true, motivo: null, ...result, revision: proposal.revision }, { requestId });
  } catch (err) {
    if (
      err instanceof LlmBudgetExceededError ||
      err instanceof LlmProviderUnknownError ||
      err instanceof LlmModelNotEnabledError
    ) {
      return ok(
        {
          disponivel: false,
          motivo: err.message,
          mudancas: [],
          nao_entendido: null,
          revision: proposal.revision,
        },
        { requestId },
      );
    }
    throw err;
  }
}
