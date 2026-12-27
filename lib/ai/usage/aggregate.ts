
import { z } from "zod";

const number = z.coerce.number();

const aggregateSchema = z.object({
  chamadas: number,
  custo_cents: number,
  input_tokens: number,
  output_tokens: number,
  cache_read_tokens: number,

  chamadas_cacheaveis: number,
  input_tokens_cacheaveis: number,
  cache_read_tokens_cacheaveis: number,
  cache_write_tokens: number,
  p50_latency_ms: number,
  p95_latency_ms: number,
});


export const aiUsageSchema = z.object({


  totais: aggregateSchema.extend({ turnos: number, custo_dos_turnos_cents: number }),
  dias: z.array(aggregateSchema.extend({ dia: z.string() })),
  purposes: z.array(aggregateSchema.extend({ purpose: z.string() })),
  inbounds: z.record(z.string(), number),
  handoffs: z.record(z.string(), number),
});

export type DatabaseAiUsage = z.infer<typeof aiUsageSchema>;

export interface UsagePayload {
  range: { from: string; to: string };
  totals: {
    cost_cents: number;
    total_tokens: number;

    invocations: number;
    input_tokens: number;
    cache_read_tokens: number;

    cache_hit_rate: number;

    cacheable_input_tokens: number;
    cacheable_cache_read_tokens: number;

    cacheable_invocations: number;
    agent_turns: number;

    avg_cost_per_turn_cents: number | null;

    p50_latency_ms: number;
    p95_latency_ms: number;
    handoff_rate: number;
  };
  series: {
    cost_cents: Array<{ day: string; value: number }>;
    total_tokens: Array<{ day: string; value: number }>;
    p50_latency_ms: Array<{ day: string; value: number }>;
    p95_latency_ms: Array<{ day: string; value: number }>;
    handoff_rate: Array<{ day: string; value: number }>;
  };
  by_kind: Record<string, number>;
}

/** Format a Date as YYYY-MM-DD in UTC. */
export function toUtcDay(d: Date): string {
  return d.toISOString().slice(0, 10);
}

/** Build a contiguous list of UTC day strings from `from` to `to` inclusive. */
export function daysBetween(from: Date, to: Date): string[] {
  const out: string[] = [];
  const cursor = new Date(Date.UTC(from.getUTCFullYear(), from.getUTCMonth(), from.getUTCDate()));
  const end = new Date(Date.UTC(to.getUTCFullYear(), to.getUTCMonth(), to.getUTCDate()));
  while (cursor.getTime() <= end.getTime()) {
    out.push(toUtcDay(cursor));
    cursor.setUTCDate(cursor.getUTCDate() + 1);
  }
  return out;
}

function reason(part: number, all: number): number {
  return all > 0 ? Number((part / all).toFixed(4)) : 0;
}

export function buildUsagePayload(
  usage: DatabaseAiUsage,
  range: { from: Date; to: Date },
): UsagePayload {
  const days = daysBetween(range.from, range.to);
  const perDay = new Map(usage.dias.map((d) => [d.dia, d]));
  const series = (value: (day: string) => number) => days.map((day) => ({ day, value: value(day) }));

  let totalInbounds = 0;
  let totalHandoffs = 0;
  for (const day of days) {
    totalInbounds += usage.inbounds[day] ?? 0;
    totalHandoffs += usage.handoffs[day] ?? 0;
  }

  const t = usage.totais;
  return {
    range: { from: toUtcDay(range.from), to: toUtcDay(range.to) },
    totals: {
      cost_cents: t.custo_cents,
      total_tokens: t.input_tokens + t.output_tokens,
      invocations: t.chamadas,
      input_tokens: t.input_tokens,
      cache_read_tokens: t.cache_read_tokens,


      cache_hit_rate: reason(t.cache_read_tokens_cacheaveis, t.input_tokens_cacheaveis),
      cacheable_input_tokens: t.input_tokens_cacheaveis,
      cacheable_cache_read_tokens: t.cache_read_tokens_cacheaveis,
      cacheable_invocations: t.chamadas_cacheaveis,
      agent_turns: t.turnos,
      avg_cost_per_turn_cents: t.turnos > 0 ? t.custo_dos_turnos_cents / t.turnos : null,
      p50_latency_ms: t.p50_latency_ms,
      p95_latency_ms: t.p95_latency_ms,
      handoff_rate: reason(totalHandoffs, totalInbounds),
    },
    series: {
      cost_cents: series((day) => perDay.get(day)?.custo_cents ?? 0),
      total_tokens: series((day) => {
        const d = perDay.get(day);
        return d ? d.input_tokens + d.output_tokens : 0;
      }),
      p50_latency_ms: series((day) => perDay.get(day)?.p50_latency_ms ?? 0),
      p95_latency_ms: series((day) => perDay.get(day)?.p95_latency_ms ?? 0),
      handoff_rate: series((day) => reason(usage.handoffs[day] ?? 0, usage.inbounds[day] ?? 0)),
    },
    by_kind: Object.fromEntries(usage.purposes.map((p) => [p.purpose, p.chamadas])),
  };
}
