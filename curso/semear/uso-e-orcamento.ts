import { type Context, conversationId, timeAgo, assertNoError } from "../semear-demonstracao";

const range = (block: string) =>
  [`f1c0${block}-0000-4000-8000-000000000000`, `f1c0${block}-0000-4000-8000-999999999999`] as const;
const idAt = (block: string, n: number) => `f1c0${block}-0000-4000-8000-${String(n).padStart(12, "0")}`;
const JOBS = "0200";
const CALLS = "0300";
const EVENTS = "0400";
const DAY = 24 * 60;

const PRICE = {
  "claude-sonnet-4-6": { entrada: 3, saida: 15, cache: 0.3 },
  "claude-haiku-4-5": { entrada: 1, saida: 5, cache: 0.1 },
} as const;
type Template = keyof typeof PRICE;
const cents = (m: Template, entry: number, output: number, cache: number) =>
  Number((((entry - cache) * PRICE[m].entrada + output * PRICE[m].saida + cache * PRICE[m].cache) / 10_000).toFixed(4));

export async function clear(c: Context) {
  const { db, org } = c;
  const [c0, c1] = range(CALLS);
  assertNoError(await db.from("llm_calls").delete().eq("organization_id", org).gte("id", c0).lte("id", c1), "limpar chamadas do curso");
  const [j0, j1] = range(JOBS);
  assertNoError(await db.from("job_queue").delete().eq("organization_id", org).gte("id", j0).lte("id", j1), "limpar turnos do curso");
  const [e0, e1] = range(EVENTS);
  assertNoError(await db.from("event_log").delete().eq("organization_id", org).gte("id", e0).lte("id", e1), "limpar passagens do curso");
  assertNoError(await db.from("ai_budgets").delete().eq("organization_id", org), "limpar orçamento da clínica");
}

export async function seed(c: Context) {
  await clear(c);

  const jobs: Record<string, unknown>[] = [];
  const calls: Record<string, unknown>[] = [];
  let shift = 0;
  for (let d = 29; d >= 0; d--) {
    const day = new Date(Date.parse(timeAgo(d * DAY))).getUTCDay();
    const weekend = day === 0 || day === 6;
    const shiftsInDay = (weekend ? 9 : 22) + ((d * 7) % 5);
    for (let k = 0; k < shiftsInDay; k++) {
      shift++;
      const at = timeAgo(d * DAY + 20 + k * 31);
      const job = idAt(JOBS, shift);
      jobs.push({ id: job, organization_id: c.org, kind: "watchdog", status: "done", attempts: 1, run_after: at, created_at: at });

      const v = (shift * 37) % 100;
      const conversation = { entrada: 6_000 + v * 23, saida: 180 + ((shift * 13) % 200), cache: 4_200 + v * 14 };
      const parts: Array<{ purpose: string; modelo: Template; entrada: number; saida: number; cache: number; ms: number; doAgente?: true }> = [
        { purpose: "agent_turn", modelo: "claude-sonnet-4-6", ...conversation, ms: 2_600 + v * 26, doAgente: true },
        { purpose: "sentiment_classify", modelo: "claude-haiku-4-5", entrada: 520 + v * 2, saida: 18, cache: 0, ms: 420 + v * 4 },
      ];
      if (shift % 3 === 0) {
        parts.push({ purpose: "stage_classifier", modelo: "claude-haiku-4-5", entrada: 1_300 + v * 3, saida: 30, cache: 0, ms: 610 + v * 5 });
      }
      if (shift % 5 === 0) {
        parts.push({ purpose: "checkpoint", modelo: "claude-haiku-4-5", entrada: 2_400 + v * 6, saida: 190, cache: 0, ms: 1_100 + v * 8 });
      }
      for (const p of parts) {
        calls.push({
          id: idAt(CALLS, calls.length + 1),
          organization_id: c.org,
          job_id: job,
          agent_id: p.doAgente ? c.agenteId : null,
          purpose: p.purpose,
          provider: "anthropic",
          model: p.modelo,
          input_tokens: p.entrada,
          output_tokens: p.saida,
          cache_read_tokens: p.cache,
          cache_write_tokens: 0,
          cost_cents: cents(p.modelo, p.entrada, p.saida, p.cache),
          latency_ms: p.ms,
          status: "ok",
          created_at: at,
        });
      }
    }
  }

  for (let i = 0; i < jobs.length; i += 500) {
    assertNoError(await c.db.from("job_queue").insert(jobs.slice(i, i + 500)), "turnos da Bia");
  }
  for (let i = 0; i < calls.length; i += 500) {
    assertNoError(await c.db.from("llm_calls").insert(calls.slice(i, i + 500)), "chamadas de IA da Bia");
  }

  assertNoError(
    await c.db.from("event_log").insert(
      [
        { n: 1, conversa: 6, em: timeAgo(190) },
        { n: 2, conversa: 3, em: timeAgo(75) },
      ].map((e) => ({
        id: idAt(EVENTS, e.n),
        organization_id: c.org,
        event_type: "ai.handoff_triggered",
        entity_kind: "conversation",
        entity_id: conversationId(e.conversa),
        payload: { conversation_id: conversationId(e.conversa) },
        status: "done",
        created_at: e.em,
        updated_at: e.em,
      })),
    ),
    "passagens para uma pessoa",
  );

  assertNoError(
    await c.db.from("ai_budgets").upsert(
      {
        organization_id: c.org,
        monthly_limit_cents: 1_500,
        alarm_threshold_pct: 80,
        enforcement_mode: "avisar",
        enforcement_effective_at: null,
        last_alarm_sent_at: null,
      },
      { onConflict: "organization_id" },
    ),
    "orçamento de IA da clínica",
  );
}
