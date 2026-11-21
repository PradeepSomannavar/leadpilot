/** GET /api/v1/agenda/datas-dos-negocios?pipeline_id=&campo=&campo_fim=&de=&ate= */
import { randomUUID } from "node:crypto";
import type { NextRequest } from "next/server";

import { fail, ok } from "@/lib/api/wrappers";
import { requireRole } from "@/lib/auth/require-role";
import { itensDaCamada, type NegocioComDatas } from "@/lib/agenda/datas-dos-negocios";
import { traduzir } from "@/lib/i18n/dicionario";
import { camposDeDataDoNegocio } from "@/lib/leads/campos-do-funil";
import { LIMITE_DO_INTERVALO } from "@/lib/kanban/calendario-do-funil";
import {
  CODIGO_DATA_DE_CALENDARIO_INVALIDA,
  datasDosNegociosQuerySchema,
  recusaDeCalendario,
} from "@/lib/schemas/agenda";
import { createClient } from "@/lib/supabase/server";

export const dynamic = "force-dynamic";

/** Quantos negócios a camada lê por vez. */
export const NEGOCIOS_POR_LEITURA = 500;

/** `YYYY-MM-DD` menos N dias, no calendário puro (sem fuso: é dia, não instante). */
function diasAntes(dia: string, dias: number): string {
  const [ano, mes, d] = dia.split("-").map(Number);
  const data = new Date(ano!, mes! - 1, d!);
  data.setDate(data.getDate() - dias);
  const mm = String(data.getMonth() + 1).padStart(2, "0");
  const dd = String(data.getDate()).padStart(2, "0");
  return `${data.getFullYear()}-${mm}-${dd}`;
}

export async function GET(req: NextRequest): Promise<Response> {
  const requestId = randomUUID();
  const authz = await requireRole("viewer", { requestId, resource: "crm_leads" });
  if (!authz.ok) return authz.response;

  const orgId = authz.org.orgId;
  const t = (texto: string) => traduzir(texto, authz.user.idioma);

  const params = req.nextUrl.searchParams;
  const consulta = datasDosNegociosQuerySchema.safeParse({
    pipeline_id: params.get("pipeline_id") ?? undefined,
    campo: params.get("campo") ?? undefined,
    campo_fim: params.get("campo_fim") ?? undefined,
    de: params.get("de") ?? undefined,
    ate: params.get("ate") ?? undefined,
  });
  if (!consulta.success) {
    // O dia que não existe no calendário é recusa PRÓPRIA, e não
    // `validation_error`:
    if (recusaDeCalendario(consulta.error)) {
      return fail(CODIGO_DATA_DE_CALENDARIO_INVALIDA, t("Invalid calendar date."), 422, {
        requestId,
        details: consulta.error.flatten().fieldErrors as Record<string, unknown>,
      });
    }
    // Funil/campo ausentes mantêm a frase de sempre; o resto é "período
    // inválido" — a mesma distinção de mensagem que a leitura manual fazia.
    const faltaEscolha = consulta.error.issues.some(
      (issue) => issue.path[0] === "pipeline_id" || issue.path[0] === "campo",
    );
    return fail(
      "validation_error",
      t(faltaEscolha ? "Enter the pipeline and the date field." : "Invalid period."),
      422,
      { requestId, details: consulta.error.flatten().fieldErrors as Record<string, unknown> },
    );
  }
  const { pipeline_id: pipelineId, campo, campo_fim: campoFim, de, ate } = consulta.data;

  const supabase = await createClient();

  // O funil é conferido ANTES: id de outro tenant devolve 404, e não uma lista
  // vazia — "não existe" e "não tem negócio" são respostas diferentes, e a …
  const { data: funil, error: funilErr } = await supabase
    .from("crm_pipelines")
    .select("id, name, settings")
    .eq("organization_id", orgId)
    .eq("id", pipelineId)
    .maybeSingle();
  if (funilErr) return fail("internal_error", funilErr.message, 500, { requestId });
  if (!funil) return fail("resource_not_found", t("Pipeline not found."), 404, { requestId });

  const camposDeData = camposDeDataDoNegocio(funil.settings);
  const inicial = camposDeData.find((c) => c.key === campo);
  if (!inicial) {
    return fail("campo_nao_e_data", t("This date field no longer exists in this pipeline."), 422, {
      requestId,
    });
  }
  const final = campoFim && campoFim !== campo ? camposDeData.find((c) => c.key === campoFim) : undefined;
  if (campoFim && campoFim !== campo && !final) {
    return fail("campo_nao_e_data", t("This date field no longer exists in this pipeline."), 422, {
      requestId,
    });
  }

  const { data: etapas } = await supabase
    .from("crm_stages")
    .select("id, name")
    .eq("organization_id", orgId)
    .eq("pipeline_id", pipelineId);
  const nomeDaEtapa = new Map(
    ((etapas ?? []) as Array<{ id: string; name: string }>).map((e) => [e.id, e.name]),
  );

  const colunaInicio = `custom_fields->>${campo}`;
  const fimExclusivo = diasAntes(ate, -1);

  /** A consulta dos negócios. */
  const baseDaConsulta = supabase
    .from("crm_leads")
    .select("id, title, pipeline_id, stage_id, custom_fields")
    .eq("organization_id", orgId)
    .eq("pipeline_id", pipelineId)
    .neq("status", "archived")
    .not(colunaInicio, "is", null)
    .lt(colunaInicio, fimExclusivo);

  // A chave interpolada no `or` já passou pelo schema e foi conferida no funil.
  const colunaFim = final ? `custom_fields->>${final.key}` : null;
  const naJanela = colunaFim
    ? baseDaConsulta
        .gte(colunaInicio, diasAntes(de, LIMITE_DO_INTERVALO))
        .or(`${colunaInicio}.gte.${de},and(${colunaFim}.gte.${de},${colunaFim}.lt.${fimExclusivo})`)
    : baseDaConsulta.gte(colunaInicio, de);

  const { data: linhas, error: leadsErr } = await naJanela
    .order(colunaInicio)
    .order("id")
    .limit(NEGOCIOS_POR_LEITURA);
  if (leadsErr) return fail("internal_error", leadsErr.message, 500, { requestId });

  const negocios: NegocioComDatas[] = (
    (linhas ?? []) as Array<{
      id: string;
      title: string;
      pipeline_id: string;
      stage_id: string | null;
      custom_fields: Record<string, unknown> | null;
    }>
  ).map((linha) => ({
    id: linha.id,
    titulo: linha.title,
    funilId: linha.pipeline_id,
    funilNome: funil.name,
    etapaNome: linha.stage_id ? (nomeDaEtapa.get(linha.stage_id) ?? null) : null,
    campos: linha.custom_fields ?? {},
  }));

  const itens = itensDaCamada(
    negocios,
    {
      campo,
      rotulo: inicial.label,
      campoFim: final ? final.key : null,
      rotuloFim: final ? final.label : null,
      // O rótulo do meio é do PRODUTO (não há campo para ele): o servidor
      // assina a palavra no idioma de quem lê, como faz com as mensagens de …
      rotuloMeio: t("In progress"),
    },
    { de, ate },
  );

  return ok(
    { itens, truncado: negocios.length >= NEGOCIOS_POR_LEITURA },
    { requestId },
  );
}
