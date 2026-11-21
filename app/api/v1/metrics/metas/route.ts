/**
 * GET /api/v1/metrics/metas — a meta do mês e o progresso contra ela
 * (issue #3025, fatia 1).
 */
import { randomUUID } from "node:crypto";
import { type NextRequest } from "next/server";
import { z } from "zod";

import { fail, ok } from "@/lib/api/wrappers";
import { requireRole } from "@/lib/auth/require-role";
import { traduzir } from "@/lib/i18n/dicionario";
import { type NegocioComValor, separarValoresDoPeriodo } from "@/lib/metrics/valores-do-periodo";
import { lerPaginado } from "@/lib/supabase/pagina";
import { createClient } from "@/lib/supabase/server";

export const dynamic = "force-dynamic";

/** O único indicador desta fatia: quantidade de vendas ganhas. */
const INDICADOR_DA_FATIA = "vendas_ganhas";

const querySchema = z.object({
  from: z.string().datetime({ offset: true }).optional(),
  to: z.string().datetime({ offset: true }).optional(),
});

interface MetaCrua {
  id: string;
  periodo: string;
  indicador: string;
  pipeline_id: string | null;
  alvo: number | string;
}

interface LinhaCrua {
  id: string;
  name: string;
}

/** O 1º dia do mês da janela pedida, como `YYYY-MM-01`. */
function primeiroDiaDoMes(iso: string): string {
  return `${iso.slice(0, 7)}-01`;
}

export async function GET(req: NextRequest): Promise<Response> {
  const requestId = randomUUID();

  // Piso agent: o atendente vê a meta da empresa — é o número que a tela dele
  // mostra. A escrita é que exige manager (policy da tabela + Server Action).
  const authz = await requireRole("agent", { requestId, resource: "metrics" });
  if (!authz.ok) return authz.response;
  const t = (texto: string) => traduzir(texto, authz.user.idioma);
  const { org: activeOrg } = authz;

  const url = new URL(req.url);
  const parsed = querySchema.safeParse({
    from: url.searchParams.get("from") ?? undefined,
    to: url.searchParams.get("to") ?? undefined,
  });
  if (!parsed.success) {
    return fail("validation_failed", t("Invalid query."), 422, {
      details: parsed.error.flatten().fieldErrors as Record<string, unknown>,
      requestId,
    });
  }

  const to = parsed.data.to ? new Date(parsed.data.to) : new Date();
  const from = parsed.data.from
    ? new Date(parsed.data.from)
    : new Date(Date.UTC(to.getUTCFullYear(), to.getUTCMonth(), 1));
  if (from.getTime() >= to.getTime()) {
    return fail("validation_failed", t("Invalid window: 'from' must be before 'to'."), 422, {
      requestId,
    });
  }
  const de = from.toISOString();
  const ate = to.toISOString();
  // O mês vem do TEXTO da janela quando ela foi pedida (a string carrega o fuso
  // de quem pediu); sem `from`, cai no mês corrente do servidor.
  const periodo = parsed.data.from
    ? primeiroDiaDoMes(parsed.data.from)
    : `${de.slice(0, 7)}-01`;

  const supabase = await createClient();
  const orgId = activeOrg.orgId;

  // As metas do MÊS (o da janela) na organização ativa. `pipeline_id is null` é
  // a meta da empresa e vem primeiro;
  const { data: metasCruas, error: erroMetas } = await supabase
    .from("crm_metas")
    .select("id, periodo, indicador, pipeline_id, alvo")
    .eq("organization_id", orgId)
    .eq("periodo", periodo)
    .eq("indicador", INDICADOR_DA_FATIA);
  if (erroMetas) {
    return fail("internal_error", `crm_metas: ${erroMetas.message}`, 500, { requestId });
  }
  const metas = (metasCruas ?? []) as MetaCrua[];

  const funisComMeta = metas.map((m) => m.pipeline_id).filter((p): p is string => Boolean(p));
  let nomesDeFunil = new Map<string, string>();
  if (funisComMeta.length > 0) {
    const { data: funis, error } = await supabase
      .from("crm_pipelines")
      .select("id, name")
      .eq("organization_id", orgId);
    if (error) return fail("internal_error", `crm_pipelines: ${error.message}`, 500, { requestId });
    nomesDeFunil = new Map(((funis ?? []) as LinhaCrua[]).map((f) => [f.id, f.name]));
  }

  const saida: Array<Record<string, unknown>> = [];
  for (const meta of metas) {
    const alvo = Number(meta.alvo);
    // Linha impossível pelo schema (`crm_metas_alvo_positivo`, `alvo > 0`):
    if (!Number.isInteger(alvo) || alvo <= 0) {
      return fail(
        "internal_error",
        `crm_metas: invalid target (${String(meta.alvo)}) in goal ${meta.id}`,
        500,
        { requestId },
      );
    }

    let consulta = supabase
      .from("crm_leads")
      .select("id", { count: "exact", head: true })
      .eq("organization_id", orgId)
      .eq("status", "won")
      .gte("closed_at", de)
      .lt("closed_at", ate);
    if (meta.pipeline_id) consulta = consulta.eq("pipeline_id", meta.pipeline_id);

    const { count, error } = await consulta;
    if (error) return fail("internal_error", `crm_leads: ${error.message}`, 500, { requestId });
    const realizado = count ?? 0;

    saida.push({
      id: meta.id,
      escopo: meta.pipeline_id ? "funil" : "empresa",
      pipeline_id: meta.pipeline_id,
      pipeline_nome: meta.pipeline_id ? (nomesDeFunil.get(meta.pipeline_id) ?? null) : null,
      alvo,
      realizado,
      percentual: Math.round((realizado / alvo) * 100),
      // "Quanto falta" nunca é negativo: passar da meta não vira dívida.
      falta: Math.max(0, alvo - realizado),
      atingida: realizado >= alvo,
    });
  }

  // Depois do laço de propósito: a PRIMEIRA leitura de `crm_leads` desta rota
  // continua sendo a contagem `head:
  const leituraDeValores = await lerPaginado<NegocioComValor>((inicio, fim, contar) =>
    supabase
      .from("crm_leads")
      .select(
        "status, closed_at, currency, value_cents, recurring_value_cents, recurring_period",
        contar ? { count: "exact" } : undefined,
      )
      .eq("organization_id", orgId)
      .eq("status", "won")
      .gte("closed_at", de)
      .lt("closed_at", ate)
      .order("closed_at", { ascending: false })
      .order("id", { ascending: false })
      .range(inicio, fim),
  );
  if (leituraDeValores.erro) {
    return fail("internal_error", `crm_leads: period values: ${leituraDeValores.erro}`, 500, {
      requestId,
    });
  }
  const valoresDoPeriodo = separarValoresDoPeriodo({
    negocios: leituraDeValores.linhas,
    janela: { from: de, to: ate },
    moedaDaOrganizacao: activeOrg.currency ?? null,
    truncado: leituraDeValores.truncado,
  });

  const semMeta = saida.length === 0;

  return ok(
    {
      window: { from: de, to: ate },
      periodo,
      indicador: INDICADOR_DA_FATIA,
      metas: saida,
      // Duas parcelas SEPARADAS (nunca um total): o painel mostra as duas lado
      // a lado, e a org sem recorrência recebe zero nos dois sem nada mudar.
      valores_do_periodo: valoresDoPeriodo,
      motivo: semMeta ? "sem_meta" : null,
      explicacao: semMeta
        ? t(
            "The company hasn't set this month's goal yet. Whoever manages it can register it in Settings › Sales goal — from then on this screen shows how much has been done and how much is left.",
          )
        : null,
    },
    { requestId },
  );
}
