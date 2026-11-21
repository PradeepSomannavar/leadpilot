import { requireSupportWrite } from "@/lib/impersonate/support";
/** POST /api/v1/pipelines/[id]/stages — cria uma etapa no fim do funil. */
import { randomUUID } from "node:crypto";
import { type NextRequest } from "next/server";
import { z } from "zod";

import { respostaDeRecusa } from "@/lib/api/recusa";
import { fail, ok } from "@/lib/api/wrappers";
import { requireRole } from "@/lib/auth/require-role";
import { criarEtapa } from "@/lib/leads/stage-operations";
import { anexaFluxos, carregaFluxosPorEtapa } from "@/lib/followup/fluxos-da-etapa";
import { createClient } from "@/lib/supabase/server";
import { traduzir } from "@/lib/i18n/dicionario";

export const dynamic = "force-dynamic";

interface RouteCtx {
  params: Promise<{ id: string }>;
}

// `.max(80)`: o nome é o topo de uma coluna do quadro, não um parágrafo. O banco
// não limita, mas a tela quebra muito antes disso.
const bodySchema = z
  .object({
    name: z.string().min(1).max(80),
    expected_duration_hours: z.number().int().min(1).max(8760).nullable().optional(),
  })
  .strict();

/** GET — as etapas vivas do funil, na ordem do quadro. */
export async function GET(_req: NextRequest, ctx: RouteCtx): Promise<Response> {
  const requestId = randomUUID();
  const authz = await requireRole("manager", { requestId, resource: "pipeline_stages" });
  if (!authz.ok) return authz.response;
  const t = (texto: string) => traduzir(texto, authz.user.idioma);
  const { id } = await ctx.params;

  const supabase = await createClient();
  const { data, error } = await supabase
    .from("crm_stages")
    // A janela de esfriando, a chance de fechamento e o aviso de equipe entram
    // na leitura como as demais colunas de configuração: quem precisa "escolha
    // a etapa" também precisa saber quanto tempo cada uma leva, qual a
    // probabilidade calibrada pelo gestor e se a etapa abre aviso na Central —
    // e sem elas aqui, a tela de configurações do funil mostra os campos vazios
    // logo depois de salvar (issue #2999).
    .select(
      "id, name, position, is_won, is_lost, expected_duration_hours, win_probability, avisar_na_central",
    )
    .eq("organization_id", authz.org.orgId)
    .eq("pipeline_id", id)
    .eq("is_archived", false)
    .order("position", { ascending: true });
  if (error) return fail("internal_error", t("Failed to list stages."), 500, { requestId });

  // #3603 — a lista read-only de «quais fluxos disparam ao entrar nesta etapa».
  let fluxos: Awaited<ReturnType<typeof carregaFluxosPorEtapa>> | null = null;
  try {
    fluxos = await carregaFluxosPorEtapa(supabase, authz.org.orgId);
  } catch {
    fluxos = null;
  }

  return ok(anexaFluxos((data ?? []) as Array<{ id: string }>, fluxos), { requestId });
}

export async function POST(req: NextRequest, ctx: RouteCtx): Promise<Response> {
  const supportDenied = await requireSupportWrite();
  if (supportDenied) return supportDenied;

  const requestId = randomUUID();
  const authz = await requireRole("manager", { requestId, resource: "crm_stages" });
  if (!authz.ok) return authz.response;
  const t = (texto: string) => traduzir(texto, authz.user.idioma);

  const { id: pipelineId } = await ctx.params;

  let json: unknown;
  try {
    json = await req.json();
  } catch {
    return fail("invalid_request", t("Body is not valid JSON."), 400, { requestId });
  }

  const parsed = bodySchema.safeParse(json);
  if (!parsed.success) {
    return fail("unprocessable_entity", t("Give the stage a name — it's what appears at the top of the column."), 422, {
      requestId,
      details: parsed.error.flatten(),
    });
  }

  const supabase = await createClient();
  try {
    const { funil } = await criarEtapa(
      {
        supabase,
        organizationId: authz.org.orgId,
        actor: { type: "user", id: authz.user.id, role: authz.org.role },
        requestId,
      },
      {
        pipelineId,
        nome: parsed.data.name,
        // Só quando veio pedido: a chave ausente é o comportamento de hoje.
        ...(parsed.data.expected_duration_hours !== undefined
          ? { expected_duration_hours: parsed.data.expected_duration_hours }
          : {}),
      },
    );
    return ok(funil, { status: 201, requestId });
  } catch (err) {
    return respostaDeRecusa(err, requestId);
  }
}
