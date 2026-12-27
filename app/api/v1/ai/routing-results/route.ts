import { z } from 'zod';
import type { NextRequest } from 'next/server';
import { fail, ok } from '@/lib/api/wrappers';
import { requireRole } from '@/lib/auth/require-role';
import { roleAtLeast } from '@/lib/auth/types';
import { createAdminClient } from '@/lib/supabase/admin';

export const dynamic = 'force-dynamic';

const querySchema = z.object({
  dias: z.coerce.number().int().min(1).max(90).default(30),
  router_id: z.string().uuid().optional(),
  modo: z.enum(['tradicional_comparacao', 'jev_comparacao', 'jev_sob_demanda']).optional(),
  contexto: z.coerce.number().int().min(0).max(16).optional(),
  modelo: z.string().min(1).max(128).optional(),
});

interface Row {
  id: string; router_id: string; conversation_id: string | null; message_id: string | null;
  job_id: string | null; mode: string; context_message_count: number; origin: string;
  fallback_reason: string | null; jev_intent: string | null; traditional_intent: string | null;
  final_intent: string | null; final_agent_id: string | null; final_confidence: number | null;
  jev_model: string | null; jev_cost_cents: number | null; traditional_cost_cents: number | null;
  incomplete_cost: boolean; total_time_ms: number; review: string | null;
  reviewed_at: string | null; expected_agent_id: string | null; created_at: string;
}

const MODE_TO_DB: Record<string, string> = {
  tradicional_comparacao: 'traditional_comparison',
  jev_comparacao: 'jev_comparison',
  jev_sob_demanda: 'jev_on_demand',
};
const MODE_FROM_DB: Record<string, string> = {
  traditional_comparison: 'tradicional_comparacao',
  jev_comparison: 'jev_comparacao',
  jev_on_demand: 'jev_sob_demanda',
};
const ORIGIN_FROM_DB: Record<string, string> = {
  fallback: 'reserva',
  traditional: 'tradicional',
};
const FALLBACK_REASON_FROM_DB: Record<string, string> = {
  jev_failure: 'falha_jev',
  low_confidence: 'baixa_confianca',
  no_intent: 'sem_intencao',
  invalid_intent: 'intencao_invalida',
};
const REVIEW_FROM_DB: Record<string, string> = {
  correct: 'correto',
  incorrect: 'incorreto',
};

const quantile = (n: number[], q: number) => n.length ? n[Math.ceil(q * n.length) - 1] ?? null : null;

export async function GET(req: NextRequest): Promise<Response> {
  const authz = await requireRole('manager', { resource: 'jev_router_decisions' });
  if (!authz.ok) return authz.response;
  const parsed = querySchema.safeParse(Object.fromEntries(new URL(req.url).searchParams));
  if (!parsed.success) return fail('invalid_query', 'Invalid filters.', 422, { details: parsed.error.issues });
  const filter = parsed.data;
  const db = createAdminClient();
  // The generated type will be updated by the schema pipeline; the table is created
  // by this feature's migration, and every query filters the session's organization.
  let q = db.from('jev_router_decisions').select('*')
    .eq('organization_id', authz.org.orgId)
    .gte('created_at', new Date(Date.now() - filter.dias * 86400000).toISOString())
    .order('created_at', { ascending: false }).limit(500);
  if (filter.router_id) q = q.eq('router_id', filter.router_id);
  if (filter.modo) q = q.eq('mode', MODE_TO_DB[filter.modo] ?? filter.modo);
  if (filter.contexto !== undefined) q = q.eq('context_message_count', filter.contexto);
  const { data, error } = await q;
  if (error) return fail('query_failed', 'We couldn\'t load the routing.', 500);
  const rows = (data ?? []) as unknown as Row[];
  const ids = rows.flatMap((l) => l.message_id ? [l.message_id] : []);
  const jobs = [...new Set(rows.flatMap((l) => l.job_id ? [l.job_id] : []))];
  const routers = [...new Set(rows.map((l) => l.router_id))];
  const [obs, calls, members, routerRows] = await Promise.all([
    ids.length ? db.from('jev_observations').select('message_id,jev_label,current_label,jev_intent,current_intent,agreed,model')
      .eq('organization_id', authz.org.orgId).eq('task', 'router').in('message_id', ids) : Promise.resolve({ data: [], error: null }),
    jobs.length ? db.from('llm_calls').select('job_id,provider,cost_cents,model')
      .eq('organization_id', authz.org.orgId).eq('purpose', 'intent_router').in('job_id', jobs).limit(1500) : Promise.resolve({ data: [], error: null }),
    routers.length ? db.from('ai_router_members').select('router_id,agent_id,intent_name')
      .eq('organization_id', authz.org.orgId).in('router_id', routers) : Promise.resolve({ data: [], error: null }),
    routers.length ? db.from('ai_routers').select('id,name')
      .eq('organization_id', authz.org.orgId).in('id', routers) : Promise.resolve({ data: [], error: null }),
  ]);
  if (obs.error || calls.error || members.error || routerRows.error) return fail('query_failed', 'Couldn\'t load the measurements.', 500);
  const byMessage = new Map((obs.data ?? []).map((o) => [o.message_id, o]));
  const byJob = new Map<string, Array<{ provider: string; cost_cents: number | null; model: string }>>();
  for (const c of calls.data ?? []) {
    if (!c.job_id) continue;
    const arr = byJob.get(c.job_id) ?? [];
    arr.push(c);
    byJob.set(c.job_id, arr);
  }
  const cases = rows.map((l) => {
    const observation = l.message_id ? byMessage.get(l.message_id) : null;
    const costs = l.job_id ? byJob.get(l.job_id) ?? [] : [];
    const sum = (kind: 'jev' | 'tradicional') => {
      const sides = costs.filter((c) => kind === 'jev' ? c.provider === 'typesafe' : c.provider !== 'typesafe');
      return sides.length === 0 ? null : sides.some((c) => c.cost_cents === null)
        ? null : sides.reduce((total, c) => total + Number(c.cost_cents), 0);
    };
    const custoJev = costs.some((c) => c.provider === 'typesafe') ? sum('jev') : l.jev_cost_cents;
    const custoTradicional = costs.some((c) => c.provider !== 'typesafe') ? sum('tradicional') : l.traditional_cost_cents;
    return {
      id: l.id,
      router_id: l.router_id,
      conversation_id: l.conversation_id,
      message_id: l.message_id,
      job_id: l.job_id,
      modo: MODE_FROM_DB[l.mode] ?? l.mode,
      context_message_count: l.context_message_count,
      origem: ORIGIN_FROM_DB[l.origin] ?? l.origin,
      motivo_reserva: l.fallback_reason ? (FALLBACK_REASON_FROM_DB[l.fallback_reason] ?? l.fallback_reason) : null,
      intent_final: l.final_intent,
      agent_id_final: l.final_agent_id,
      confianca_final: l.final_confidence,
      tempo_total_ms: l.total_time_ms,
      revisao: l.review ? (REVIEW_FROM_DB[l.review] ?? l.review) : null,
      revisado_em: l.reviewed_at,
      agent_id_esperado: l.expected_agent_id,
      created_at: l.created_at,
      modelo_jev: l.jev_model ?? observation?.model ?? null,
      intent_jev: l.jev_intent ?? observation?.jev_intent ?? null,
      intent_tradicional: l.traditional_intent ?? observation?.current_intent ?? null,
      destino_jev: observation?.jev_label ?? null,
      destino_tradicional: observation?.current_label ?? null,
      concordou_destino: observation?.agreed ?? null,
      custo_jev_cents: custoJev,
      custo_tradicional_cents: custoTradicional,
      custo_incompleto: custoJev === null || custoTradicional === null,
    };
  }).filter((l) => !filter.modelo || l.modelo_jev === filter.modelo);
  const times = cases.map((l) => l.tempo_total_ms).sort((a, b) => a - b);
  const pairs = cases.filter((l) => l.modo !== 'jev_sob_demanda' && l.concordou_destino !== null);
  const intentPairs = pairs.filter((l) => l.intent_jev !== null && l.intent_tradicional !== null);
  const knownCosts = cases.filter((l) => !l.custo_incompleto);
  return ok({
    casos: cases,
    membros: members.data ?? [],
    roteadores: routerRows.data ?? [],
    pode_revisar: roleAtLeast(authz.org.role, 'admin'),
    resumo: {
      total: cases.length, limite_amostra: 500, periodo_dias: filter.dias,
      sem_reserva: cases.filter((l) => l.modo === 'jev_sob_demanda' && l.origem === 'jev').length,
      reservas: cases.filter((l) => l.origem === 'reserva').length,
      motivos_reserva: Object.fromEntries(['falha_jev','baixa_confianca','sem_intencao','intencao_invalida'].map((m) => [m, cases.filter((l) => l.motivo_reserva === m).length])),
      custo_total_cents: knownCosts.reduce((s, l) => s + Number(l.custo_jev_cents ?? 0) + Number(l.custo_tradicional_cents ?? 0), 0),
      custos_incompletos: cases.length - knownCosts.length,
      mediana_ms: quantile(times, .5), p95_ms: quantile(times, .95),
      comparacoes_destino: pairs.length,
      concordancias_destino: pairs.filter((l) => l.concordou_destino).length,
      comparacoes_intencao: intentPairs.length,
      concordancias_intencao: intentPairs.filter((l) => l.intent_jev === l.intent_tradicional).length,
      revisados: cases.filter((l) => l.revisao !== null).length,
      corretos_revisados: cases.filter((l) => l.revisao === 'correto').length,
    },
  });
}
