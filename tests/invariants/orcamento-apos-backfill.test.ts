import { readFileSync } from "node:fs";
import { join } from "node:path";

import { beforeAll, describe, expect, it } from "vitest";

import { sql } from "./psql-transporte";

const BASELINE = join(process.cwd(), "supabase", "baseline.sql");

const ORG = "d0000000-0000-4000-8000-0000000000d0";
const AGENT = "d1000000-0000-4000-8000-0000000000d1";

function blockOfBaseline(brand: string): string | null {
  const text = readFileSync(BASELINE, "utf8");
  const start = text.indexOf(brand);
  if (start === -1) return null;
  const rest = text.slice(start + brand.length);
  const end = rest.indexOf("\n-- ---- ");
  return rest.slice(0, end === -1 ? undefined : end);
}

const BACKFILL = blockOfBaseline("-- ---- uma tabela de telemetria de IA, não duas (migration 0130) ----");
const RECOMPUTO = blockOfBaseline(
  "-- ---- o orçamento do mês não conta o backfill como gasto novo (migration 0140) ----",
);


const GASTO_REAL_OF_MONTH = 1200;

function seed(): void {
  sql(`
    delete from public.llm_calls where organization_id = '${ORG}';
    delete from public.ai_invocations where organization_id = '${ORG}';
    delete from public.ai_budgets where organization_id = '${ORG}';
    delete from public.ai_agents where id = '${AGENT}';
    delete from public.organizations where id = '${ORG}';

    insert into public.organizations (id, slug, legal_name, display_name)
      values ('${ORG}', 'inv-orcamento', 'Invariante Orcamento LTDA', 'Invariante Orcamento');
    insert into public.ai_agents (id, organization_id, name, system_prompt)
      values ('${AGENT}', '${ORG}', 'agente do invariante', 'prompt do invariante');

    -- 6 do MÊS CORRENTE (600) + 4 de TRÊS MESES ATRÁS (400, que não entram na
    -- conta do mês e eram somadas mesmo assim).
    insert into public.ai_invocations
      (organization_id, agent_id, invocation_kind, model, prompt_tokens, completion_tokens, latency_ms, cost_cents, created_at)
    select '${ORG}'::uuid, '${AGENT}'::uuid, 'bot_respond', 'claude-legado', 10, 10, 100, 100, date_trunc('month', now()) + interval '1 hour'
      from generate_series(1, 6)
    union all
    select '${ORG}'::uuid, '${AGENT}'::uuid, 'bot_respond', 'claude-legado', 10, 10, 100, 100, date_trunc('month', now()) - interval '3 months'
      from generate_series(1, 4);

    -- 6 do agent-engine, mês corrente (600).
    insert into public.llm_calls
      (organization_id, purpose, provider, model, input_tokens, output_tokens, cost_cents, latency_ms, created_at)
    select '${ORG}'::uuid, 'agent_turn', 'anthropic', 'claude-novo', 10, 10, 100, 100, date_trunc('month', now()) + interval '1 hour'
      from generate_series(1, 6);

    -- O contador começa do zero, como numa instalação que acabou de recomputar.
    insert into public.ai_budgets (organization_id, current_month_consumed_cents)
      values ('${ORG}', 0)
      on conflict (organization_id) do update set current_month_consumed_cents = 0;
  `);
}

function consumption(): number {
  return Number(
    sql(`select current_month_consumed_cents from public.ai_budgets where organization_id = '${ORG}';`),
  );
}


function applyUpdate(): void {
  sql(`${BACKFILL}\n${RECOMPUTO}`);
}

describe("update.sh does not invent AI expense", () => {
  beforeAll(() => {
    expect(
      BACKFILL,
      "não achei o bloco do backfill da 0130 no baseline.sql — o instrumento perdeu o alvo, não é aprovação",
    ).not.toBeNull();
    expect(
      RECOMPUTO,
      "não achei o bloco do recomputo da 0140 no baseline.sql — sem ele o contador infla a cada update.sh",
    ).not.toBeNull();
    seed();
  });

  it("the scenario is set as the test assumes (positive control)", () => {


    expect(Number(sql(`select count(*) from public.ai_invocations where organization_id = '${ORG}';`))).toBe(10);
    expect(Number(sql(`select count(*) from public.llm_calls where organization_id = '${ORG}';`))).toBe(6);
    expect(consumption()).toBe(0);
  });

  it("after an update.sh, the month's consumption is the REAL expense", () => {
    applyUpdate();
    expect(
      consumption(),
      "o contador do mês saiu do gasto real — foi assim que uma organização que não gastou nada a mais " +
        "viu o agente pausar no dia da atualização",
    ).toBe(GASTO_REAL_OF_MONTH);
  });

  it("lines from past months do not enter the month's account", () => {
    expect(
      Number(sql(`select count(*) from public.llm_calls
                   where organization_id = '${ORG}' and legacy_invocation_id is not null;`)),
    ).toBe(10);
    expect(consumption()).toBe(GASTO_REAL_OF_MONTH);
  });

  it("re-applying the baseline does not change the number", () => {
    applyUpdate();
    const afterOfSecond = consumption();
    applyUpdate();
    expect(consumption()).toBe(afterOfSecond);
    expect(
      consumption(),
      "o número estabilizou, mas no valor errado — estabilidade sozinha não é correção",
    ).toBe(GASTO_REAL_OF_MONTH);
  });

  it("NEW spending after the update continues to be counted", () => {


    sql(`insert into public.llm_calls
           (organization_id, purpose, provider, model, input_tokens, output_tokens, cost_cents, latency_ms)
         values ('${ORG}', 'agent_turn', 'anthropic', 'claude-novo', 10, 10, 250, 100);`);
    expect(consumption()).toBe(GASTO_REAL_OF_MONTH + 250);
  });
});
