import { requireSupportWrite } from "@/lib/impersonate/support";
/**
 * GET/PUT /api/v1/pipelines/[id]/agent-mapping — quem diz ao agente onde ficam
 * as etapas DESTE funil.
 */
import { randomUUID } from "node:crypto";
import { type NextRequest } from "next/server";
import { z } from "zod";

import { fail, ok } from "@/lib/api/wrappers";
import { audit } from "@/lib/audit";
import { requireRole } from "@/lib/auth/require-role";
import { LEAD_STAGES, type LeadStage } from "@/lib/agent-engine/agent/lead-state";
import { diffParaUpdates, validarMapeamento, type EtapaDoMapa } from "@/lib/leads/agent-mapping";
import { anexaFluxos, carregaFluxosPorEtapa, type FluxosPorEtapa } from "@/lib/followup/fluxos-da-etapa";
import { createClient } from "@/lib/supabase/server";
import { traduzir } from "@/lib/i18n/dicionario";

export const dynamic = "force-dynamic";

interface RouteCtx {
  params: Promise<{ id: string }>;
}

/**
 * `.min(1)` e não `.uuid()`: um id que não é uuid ainda é "etapa que não faz
 * parte deste funil", e a regra pura responde isso em português com o nome do …
 */
const escolha = z.string().min(1).nullable();

/**
 * `satisfies` é a guarda de compilação do contrato total: se `LEAD_STAGES`
 * ganhar um passo e esta lista não, o `tsc` quebra aqui em vez de a rota aceitar …
 */
const bodySchema = z.object({
  mapeamento: z
    .object({
      new: escolha,
      contacted: escolha,
      qualifying: escolha,
      qualified: escolha,
      negotiating: escolha,
      won: escolha,
      lost: escolha,
    } satisfies Record<LeadStage, typeof escolha>)
    .strict(),
});

/**
 * Estado do funil como a tela precisa dele. Devolve `null` quando o pipeline não
 * é desta organização — para o chamador isso é 404, e é a MESMA resposta de um …
 */
/**
 * A etapa como ESTA rota a lê: a régua do mapeamento mais a autoria da última
 * mudança de configuração.
 */
type EtapaComAutoria = EtapaDoMapa & {
  /** Chance de fechamento calibrada pelo gestor, 0–100; `null` = sem calibração. */
  win_probability?: number | null;
  avisar_na_central?: boolean | null;
  /**
   * Janela de "esfriando" da etapa, em horas (`crm_stages.expected_duration_hours`).
   * `null` = a etapa não configurou e o radar usa o padrão de 24 h/72 h.
   */
  expected_duration_hours?: number | null;
  last_change_actor_kind: string | null;
  last_change_at: string | null;
};

async function lerFunil(
  supabase: Awaited<ReturnType<typeof createClient>>,
  orgId: string,
  pipelineId: string,
): Promise<{ etapas: EtapaComAutoria[] } | null> {
  const { data: pipeline, error: pipeErr } = await supabase
    .from("crm_pipelines")
    .select("id")
    .eq("id", pipelineId)
    .eq("organization_id", orgId)
    .maybeSingle();
  if (pipeErr) throw new Error(pipeErr.message);
  if (!pipeline) return null;

  const { data, error } = await supabase
    .from("crm_stages")
    // A autoria entra na MESMA leitura que a tela de etapas já faz. Uma segunda
    // consulta só para ela seria um round-trip por render numa tela de
    // configuração — e um caminho a mais para a lista e a autoria divergirem.
    .select(
      "id, name, is_won, is_lost, win_probability, agent_stage_hint, avisar_na_central, expected_duration_hours, last_change_actor_kind, last_change_at",
    )
    .eq("organization_id", orgId)
    .eq("pipeline_id", pipelineId)
    .eq("is_archived", false)
    .order("position", { ascending: true });
  if (error) throw new Error(error.message);

  return { etapas: (data ?? []) as unknown as EtapaComAutoria[] };
}

/** Os sete passos sempre presentes: quem lê não precisa saber quais faltam. */
function mapaDeEtapas(etapas: EtapaDoMapa[]): Record<LeadStage, string | null> {
  const mapa = Object.fromEntries(LEAD_STAGES.map((p) => [p, null])) as Record<
    LeadStage,
    string | null
  >;
  for (const e of etapas) {
    const hint = e.agent_stage_hint;
    if (hint && (LEAD_STAGES as readonly string[]).includes(hint)) {
      mapa[hint as LeadStage] = e.id;
    }
  }
  return mapa;
}

function corpo(etapas: EtapaComAutoria[], fluxos: FluxosPorEtapa | null) {
  // #3603 — `fluxos` é a lista read-only de «quais fluxos disparam ao entrar
  // nesta etapa», anexada pela MESMA função que o GET das etapas usa.
  const comFluxos = anexaFluxos(
    etapas.map((e) => ({
      id: e.id,
      name: e.name,
      is_won: e.is_won,
      is_lost: e.is_lost,
      // #2999: o select trazia a coluna desde bec1ab38c, mas o corpo a deixava
      // cair — a tela de etapas lê DAQUI e mostrava a chance vazia ao recarregar.
      win_probability: e.win_probability ?? null,
      avisar_na_central: e.avisar_na_central === true,
      // A janela de esfriando viaja na MESMA leitura: a tela de etapas é quem
      // a edita, e sem ela aqui o campo nasceria sempre vazio — uma edição …
      expected_duration_hours: e.expected_duration_hours ?? null,
      last_change_actor_kind: e.last_change_actor_kind ?? null,
      last_change_at: e.last_change_at ?? null,
    })),
    fluxos,
  );

  return {
    // `anexaFluxos` só cria o campo quando a leitura dos fluxos respondeu:
    // ausente é "não carregou", lista vazia é "não há nenhum".
    etapas: comFluxos,
    mapeamento: mapaDeEtapas(etapas),
  };
}

export async function GET(_req: NextRequest, ctx: RouteCtx): Promise<Response> {
  const requestId = randomUUID();
  const authz = await requireRole("manager", { requestId, resource: "pipeline_agent_mapping" });
  if (!authz.ok) return authz.response;
  const t = (texto: string) => traduzir(texto, authz.user.idioma);

  const { id: pipelineId } = await ctx.params;
  const supabase = await createClient();

  try {
    const funil = await lerFunil(supabase, authz.org.orgId, pipelineId);
    if (!funil) return fail("not_found", t("Pipeline not found."), 404, { requestId });
    // #3603 — uma consulta só para o funil inteiro (não uma por etapa). Falha
    // aqui NÃO derruba a leitura do mapeamento:
    let fluxos: FluxosPorEtapa | null = null;
    try {
      fluxos = await carregaFluxosPorEtapa(supabase, authz.org.orgId);
    } catch {
      fluxos = null;
    }
    return ok(corpo(funil.etapas, fluxos), { requestId });
  } catch (err) {
    return fail("internal_error", (err as Error).message, 500, { requestId });
  }
}

export async function PUT(req: NextRequest, ctx: RouteCtx): Promise<Response> {
  const supportDenied = await requireSupportWrite();
  if (supportDenied) return supportDenied;

  const requestId = randomUUID();
  const authz = await requireRole("manager", { requestId, resource: "pipeline_agent_mapping" });
  if (!authz.ok) return authz.response;
  const t = (texto: string) => traduzir(texto, authz.user.idioma);
  const orgId = authz.org.orgId;

  const { id: pipelineId } = await ctx.params;

  let json: unknown;
  try {
    json = await req.json();
  } catch {
    return fail("invalid_request", t("Body is not valid JSON."), 400, { requestId });
  }

  const parsed = bodySchema.safeParse(json);
  if (!parsed.success) {
    return fail(
      "validation_failed",
      t("Send the full mapping of the seven support steps."),
      422,
      { requestId, details: parsed.error.flatten() },
    );
  }

  const supabase = await createClient();

  let funil: Awaited<ReturnType<typeof lerFunil>>;
  try {
    funil = await lerFunil(supabase, orgId, pipelineId);
  } catch (err) {
    return fail("internal_error", (err as Error).message, 500, { requestId });
  }
  // Pipeline de outra org morre AQUI, antes de qualquer escrita: responder 404
  // depois de gravar seria pior que responder 200.
  if (!funil) return fail("not_found", t("Pipeline not found."), 404, { requestId });

  const { mapeamento } = parsed.data;

  // ⚠️ VALIDAR ANTES DE TOCAR O BANCO. O CHECK da 0084 é a rede de segurança, não
  // a primeira linha:
  const veredito = validarMapeamento(mapeamento, funil.etapas);
  if (!veredito.ok) {
    return fail("unprocessable_entity", veredito.erros[0]!, 422, {
      requestId,
      details: { erros: veredito.erros },
    });
  }

  const updates = diffParaUpdates(funil.etapas, mapeamento);

  // ⚠️ EM SEQUÊNCIA, NA ORDEM DO DIFF. O índice único `uniq_crm_stages_pipeline_hint`
  // é imediato:
  for (const u of updates) {
    const { error } = await supabase
      .from("crm_stages")
      .update({ agent_stage_hint: u.hint })
      .eq("id", u.stageId)
      .eq("organization_id", orgId)
      .eq("pipeline_id", pipelineId);
    if (!error) continue;

    // As duas recusas do banco significam a mesma coisa para o usuário: o funil
    // mudou entre a leitura e a gravação.
    const nome = funil.etapas.find((e) => e.id === u.stageId)?.name ?? "escolhida";
    const conflito: Record<string, string> = {
      "23505": `The «${nome}» stage already represents that step of the conversation.`,
      "23514": `The «${nome}» stage changed role in this pipeline (won or lost) while you were editing.`,
    };
    const motivo = conflito[(error as { code?: string }).code ?? ""];
    if (motivo) {
      return fail("state_conflict", `${motivo} Reload the page and try again.`, 409, {
        requestId,
      });
    }
    return fail("internal_error", error.message, 500, { requestId });
  }

  if (updates.length > 0) {
    void audit({
      action: "pipeline.agent_mapping_updated",
      actorUserId: authz.user.id,
      organizationId: orgId,
      resourceType: "crm_pipeline",
      resourceId: pipelineId,
      requestId,
      metadata: { mapeamento, updates },
    });
  }

  // Relê em vez de espelhar o que foi pedido: a tela mostra o que o banco tem,
  // inclusive se um update parcial deixou o funil diferente do mapa enviado.
  try {
    const depois = await lerFunil(supabase, orgId, pipelineId);
    if (!depois) return fail("not_found", t("Pipeline not found."), 404, { requestId });
    // #3603 — a resposta do PUT SUBSTITUI o cache da tela, então ela carrega a
    // lista de fluxos igual ao GET:
    let fluxos: FluxosPorEtapa | null = null;
    try {
      fluxos = await carregaFluxosPorEtapa(supabase, orgId);
    } catch {
      fluxos = null;
    }
    return ok(corpo(depois.etapas, fluxos), { requestId });
  } catch (err) {
    return fail("internal_error", (err as Error).message, 500, { requestId });
  }
}
