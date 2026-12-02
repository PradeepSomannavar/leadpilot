import { readFileSync } from "node:fs";
import { join } from "node:path";

import { beforeAll, describe, expect, it } from "vitest";

import { SQL_ORCAMENTO, PISO_DE_TETO_CENTS } from "@/lib/agent-engine/edge/llm/orcamento";

import { sql } from "./psql-transporte";

const BASELINE = join(process.cwd(), "supabase", "baseline.sql");


const ORG_HERDADA = "e0000000-0000-4000-8000-0000000000e0";
const ORG_RESCUE = "e1000000-0000-4000-8000-0000000000e1";
const ORG_ZERO = "e2000000-0000-4000-8000-0000000000e2";
const ORG_STRING = "e3000000-0000-4000-8000-0000000000e3";
const ORGWITHOUTROW = "e4000000-0000-4000-8000-0000000000e4";
const ORG_GATE = "e5000000-0000-4000-8000-0000000000e5";

const ALL = [ORG_HERDADA, ORG_RESCUE, ORG_ZERO, ORG_STRING, ORGWITHOUTROW, ORG_GATE];

function blockOfBaseline(brand: string): string | null {
  const text = readFileSync(BASELINE, "utf8");
  const start = text.indexOf(brand);
  if (start === -1) return null;
  const rest = text.slice(start + brand.length);
  const end = rest.indexOf("\n-- ---- ");
  return rest.slice(0, end === -1 ? undefined : end);
}

const BLOCK_0159 = blockOfBaseline("-- ---- o teto de IA que vincula (migration 0159) ----");
const BLOCK_0160 = blockOfBaseline("-- ---- ai_budgets só se escreve pela rota (migration 0160) ----");

function companheiraDoAiBudgets(): string | null {
  const m =
    /revoke insert, update, delete, truncate on table public\.ai_budgets from authenticated, anon;/.exec(
      readFileSync(BASELINE, "utf8"),
    );
  return m ? m[0] : null;
}

const list = (ids: string[]): string => ids.map((i) => `'${i}'`).join(",");

function undo0159(): void {
  sql(`
    alter table public.ai_budgets drop constraint if exists ai_budgets_enforcement_mode_check;
    alter table public.ai_budgets drop constraint if exists ai_budgets_bloquear_precisa_de_teto;
    alter table public.ai_budgets drop column if exists enforcement_mode;
    alter table public.ai_budgets drop column if exists enforcement_effective_at;
  `);
}

function applyBlock(): void {
  sql(BLOCK_0159 as string);
}

function clear(): void {
  sql(`
    delete from public.llm_calls where organization_id in (${list(ALL)});
    delete from public.agent_inbox_items where organization_id in (${list(ALL)});
    delete from public.ai_budgets where organization_id in (${list(ALL)});
    delete from public.organizations where id in (${list(ALL)});
  `);
}


function seedBeforeOf0159(): void {
  clear();
  sql(`
    insert into public.organizations (id, slug, legal_name, display_name, settings) values
      ('${ORG_HERDADA}',  'inv-orc-herdada',  'Herdada LTDA',  'Herdada',  '{}'::jsonb),
      ('${ORG_RESCUE}',  'inv-orc-resgate',  'Resgate LTDA',  'Resgate',  '{"llm":{"monthly_budget_cents":700}}'::jsonb),
      ('${ORG_ZERO}',     'inv-orc-zero',     'Zero LTDA',     'Zero',     '{"llm":{"monthly_budget_cents":0}}'::jsonb),
      ('${ORG_STRING}',   'inv-orc-string',   'String LTDA',   'String',   '{"llm":{"monthly_budget_cents":"700"}}'::jsonb),
      ('${ORGWITHOUTROW}','inv-orc-semlinha', 'SemLinha LTDA', 'SemLinha', '{"llm":{"monthly_budget_cents":900}}'::jsonb),
      ('${ORG_GATE}',     'inv-orc-gate',     'Gate LTDA',     'Gate',     '{}'::jsonb);

    -- ⚠️ A LINHA VEM ANTES DO BLOCO. É o caso (b) do desenho, e é o que separa o
    -- caminho \`install.sh\` (tabela vazia, tudo verde por vacuidade) do
    -- \`update.sh\` de quem já usa o produto. Um desenho anterior desta feature
    -- morreu exatamente aqui, com o CI verde.
    insert into public.ai_budgets (organization_id, monthly_limit_cents) values
      ('${ORG_HERDADA}', 5000),
      ('${ORG_RESCUE}', 5000),
      ('${ORG_ZERO}', 5000),
      ('${ORG_STRING}', 5000),
      ('${ORG_GATE}', 5000);
  `);
}


function field(org: string, column: string): string {
  return sql(`select coalesce(${column}::text, '') from public.ai_budgets where organization_id = '${org}';`);
}

function runGate(org: string): {
  teto: string;
  modo: string;
  efetivoEm: string;
  limiarPct: string;
  gasto: string;
  avisadoAntes: string;
} {
  const text = SQL_ORCAMENTO.replace(/\$1/g, `'${org}'::uuid`)
    .replace(/\$2/g, `'Titulo do aviso'`)
    .replace(/\$3/g, `'Corpo do aviso'`);
  const [limit = "", mode = "", effectiveIn = "", thresholdPct = "", spend = "", noticedBefore = ""] = sql(
    text,
  ).split("|");
  return { teto: limit, modo: mode, efetivoEm: effectiveIn, limiarPct: thresholdPct, gasto: spend, avisadoAntes: noticedBefore };
}

function itemsAbertos(org: string, kind: string): number {
  return Number(
    sql(
      `select count(*) from public.agent_inbox_items
        where organization_id = '${org}' and kind = '${kind}' and status = 'open';`,
    ),
  );
}


function gastar(org: string, cents: number): void {
  sql(`insert into public.llm_calls
         (organization_id, purpose, provider, model, input_tokens, output_tokens, cost_cents, latency_ms)
       values ('${org}', 'agent_turn', 'anthropic', 'claude-sonnet-4', 10, 10, ${cents}, 100);`);
}

describe("the budget ceiling is born unarmed, and the gate does what it promises", () => {
  beforeAll(() => {
    expect(
      BLOCK_0159,
      "não achei o bloco da 0159 no baseline.sql — o instrumento perdeu o alvo, e perder o alvo não é aprovação",
    ).not.toBeNull();
    expect(
      BLOCK_0160,
      "não achei o bloco da 0160 no baseline.sql — sem ele a REST do Supabase escreve o teto sem escada",
    ).not.toBeNull();
    expect(
      SQL_ORCAMENTO.includes("fn_gasto_de_ia_do_mes"),
      "o statement do gate deixou de chamar a régua única — guarda de vacuidade",
    ).toBe(true);
  });

  describe("applying the block does not arm anyone", () => {
    let eligibleToRescue = "";

    beforeAll(() => {
      seedBeforeOf0159();
      undo0159();
      eligibleToRescue = sql(
        `select coalesce(string_agg(o.id::text, ',' order by o.id), '')
           from public.organizations o
          where jsonb_typeof(o.settings->'llm'->'monthly_budget_cents') = 'number'
            and (o.settings->'llm'->>'monthly_budget_cents')::numeric >= 100
            and (o.settings->'llm'->>'monthly_budget_cents')::numeric <= 2147483647;`,
      );
      applyBlock();
    });

    it("(a) NO organization goes armed beyond what the ransom covers", () => {
      expect(
        eligibleToRescue,
        "guarda de vacuidade: nenhuma org elegível ao resgate — a fixture não montou o cenário",
      ).not.toBe("");
      expect(
        sql(
          `select coalesce(string_agg(organization_id::text, ',' order by organization_id), '')
             from public.ai_budgets where enforcement_mode <> 'off';`,
        ),
        "uma organização saiu do bloco podendo parar a IA sem ninguém ter escolhido isso",
      ).toBe(eligibleToRescue);
    });

    it("(b) the day of update.sh: the line that ALREADY existed with 5000 remains unarmed", () => {
      expect(field(ORG_HERDADA, "monthly_limit_cents"), "o teto herdado foi reescrito").toBe("5000");
      expect(field(ORG_HERDADA, "enforcement_mode")).toBe("off");
      expect(
        field(ORG_HERDADA, "enforcement_effective_at"),
        "carência não-nula numa linha que ninguém armou",
      ).toBe("");
    });

    it("(d) rescue B→A: anyone who is blocked by jsonb TODAY remains blocked", () => {
      expect(field(ORG_RESCUE, "monthly_limit_cents")).toBe("700");
      expect(field(ORG_RESCUE, "enforcement_mode")).toBe("bloquear");
      expect(
        field(ORG_RESCUE, "enforcement_effective_at"),
        "sem carência de propósito: essa org JÁ está capada nesse número, e 72h de folga AFROUXARIA",
      ).not.toBe("");
      expect(
        sql(`select coalesce(settings->'llm'->>'monthly_budget_cents','') from public.organizations where id = '${ORG_RESCUE}';`),
        "duas verdades sobre o mesmo teto",
      ).toBe("");
    });

    it("(e) jsonb 0 is NOT rescued — 0 was 'no limit' on screen and 'blocks all' on gate", () => {
      expect(field(ORG_ZERO, "enforcement_mode")).toBe("off");
      expect(field(ORG_ZERO, "monthly_limit_cents"), "o teto foi reescrito por um valor não resgatado").toBe("5000");
    });

    it("(f) jsonb with wrong form is not rescued AND does not drop the block (22P02)", () => {
      expect(field(ORG_STRING, "enforcement_mode")).toBe("off");
      expect(field(ORG_STRING, "monthly_limit_cents")).toBe("5000");
    });

    it("(g) org with current ceiling and NO line in ai_budgets gains line and is rescued", () => {
      expect(field(ORGWITHOUTROW, "monthly_limit_cents")).toBe("900");
      expect(field(ORGWITHOUTROW, "enforcement_mode")).toBe("bloquear");
    });

    it("(c) re-applying the block does not change a line (update.sh runs every update)", () => {
      const before = sql(
        `select organization_id::text || '|' || monthly_limit_cents::text || '|' || enforcement_mode
           from public.ai_budgets where organization_id in (${list(ALL)}) order by 1;`,
      );
      applyBlock();
      applyBlock();
      expect(
        sql(
          `select organization_id::text || '|' || monthly_limit_cents::text || '|' || enforcement_mode
             from public.ai_budgets where organization_id in (${list(ALL)}) order by 1;`,
        ),
        "a segunda passada mudou o estado — cada update.sh do cliente mexeria no teto dele",
      ).toBe(before);
    });

    it("(l) CHECK refuses unknown mode and refuses 'block' without useful ceiling", () => {
      expect(() =>
        sql(`update public.ai_budgets set enforcement_mode = 'xpto' where organization_id = '${ORG_HERDADA}';`),
      ).toThrow();
      expect(() =>
        sql(
          `update public.ai_budgets set enforcement_mode = 'bloquear', monthly_limit_cents = ${
            PISO_DE_TETO_CENTS - 50
          } where organization_id = '${ORG_HERDADA}';`,
        ),
      ).toThrow();

      sql(
        `update public.ai_budgets set enforcement_mode = 'avisar' where organization_id = '${ORG_HERDADA}';
         update public.ai_budgets set enforcement_mode = 'off' where organization_id = '${ORG_HERDADA}';`,
      );
      expect(field(ORG_HERDADA, "enforcement_mode")).toBe("off");
    });

    it("(h) the spending rule is not reachable by the key that goes to the browser", () => {
      for (const role of ["anon", "authenticated"]) {
        expect(
          sql(`select has_function_privilege('${role}', 'public.fn_gasto_de_ia_do_mes(uuid)', 'EXECUTE');`),
          `${role} pode ler o gasto de QUALQUER organização passando o uuid`,
        ).toBe("f");
      }
      expect(
        sql(`select has_function_privilege('service_role', 'public.fn_gasto_de_ia_do_mes(uuid)', 'EXECUTE');`),
        "revogar de quem PRECISA derruba o card, a tela de saúde e o gate — controle positivo",
      ).toBe("t");
    });

    it("(0160) the ceiling cannot be written using Supabase REST, only using the ladder route", () => {
      const companheira = companheiraDoAiBudgets();
      expect(
        companheira,
        "a companheira da 0160 sumiu do baseline — sem ela este caso mediria o revoke global, não a guarda",
      ).not.toBeNull();
      sql(`grant insert, update, delete, truncate on table public.ai_budgets to anon, authenticated;`);
      sql(companheira as string);
      for (const role of ["anon", "authenticated"]) {
        for (const priv of ["INSERT", "UPDATE", "DELETE", "TRUNCATE"]) {
          expect(
            sql(`select has_table_privilege('${role}', 'public.ai_budgets', '${priv}');`),
            `${role} escreve ${priv} em ai_budgets — arma a parada sem escada, sem carência e sem auditoria`,
          ).toBe("f");
        }
      }
      expect(
        sql(`select has_table_privilege('authenticated', 'public.ai_budgets', 'SELECT');`),
        "a leitura FICA (escopada pela policy de SELECT da 0150) — tirá-la quebra clone com painel próprio",
      ).toBe("t");
    });
  });

  describe("SQL_ORCAMENTO run against Postgres — the side effect CTEs", () => {
    beforeAll(() => {

      sql(`
        delete from public.agent_inbox_items where organization_id = '${ORG_GATE}';
        delete from public.llm_calls where organization_id = '${ORG_GATE}';
        update public.ai_budgets
           set monthly_limit_cents = 1000, alarm_threshold_pct = 80, enforcement_mode = 'avisar'
         where organization_id = '${ORG_GATE}';
      `);
    });

    it("the statement runs and returns the snapshot that the decision consumes", () => {
      const r = runGate(ORG_GATE);
      expect(r.teto).toBe("1000");
      expect(r.modo).toBe("avisar");
      expect(r.limiarPct).toBe("80");
      expect(Number(r.gasto)).toBe(0);
      expect(r.avisadoAntes).toBe("f");
      expect(itemsAbertos(ORG_GATE, "budget_warning"), "abriu aviso com gasto zero").toBe(0);
    });

    it("(j0) does not depend on the 0540 index existing: the targetless form does not infer anything", () => {
      const text = SQL_ORCAMENTO.replace(/\$1/g, `'${ORG_GATE}'::uuid`)
        .replace(/\$2/g, `'Titulo do aviso'`)
        .replace(/\$3/g, `'Corpo do aviso'`);
      const output = sql(
        `begin; drop index public.agent_inbox_budget_aberto_unico; ${text}; rollback;`,
      );
      const row = output.split("\n").find((l) => l.includes("|")) ?? "";
      const [limit = "", mode = ""] = row.split("|");
      expect(limit, "o statement não avaliou sem o índice (42P10 na forma com alvo?)").toBe("1000");
      expect(mode).toBe("avisar");
    });

    it("(j) spent between threshold and ceiling opens ONE warning, and the second pass does not double", () => {
      gastar(ORG_GATE, 850);
      runGate(ORG_GATE);
      expect(itemsAbertos(ORG_GATE, "budget_warning")).toBe(1);
      runGate(ORG_GATE);
      expect(
        itemsAbertos(ORG_GATE, "budget_warning"),
        "sem o `not exists` da CTE `avisa`, cada chamada de IA vira um item na Central",
      ).toBe(1);
    });

    it("(k) `avisado_antes` is the portrait BEFORE the insertion of this pass", () => {
      sql(`delete from public.agent_inbox_items where organization_id = '${ORG_GATE}';`);
      const first = runGate(ORG_GATE);
      expect(first.avisadoAntes, "o primeiro cruzamento já se declarou avisado").toBe("f");
      expect(itemsAbertos(ORG_GATE, "budget_warning")).toBe(1);
      expect(runGate(ORG_GATE).avisadoAntes).toBe("t");
    });

    it("(k2) closing the warning by hand DOES NOT become a permanent bypass of the blockage", () => {
      sql(
        `update public.agent_inbox_items set status = 'resolved'
          where organization_id = '${ORG_GATE}' and kind = 'budget_warning';`,
      );
      expect(runGate(ORG_GATE).avisadoAntes).toBe("t");
    });

    it("(i) spending back below the threshold RETRACTS open items", () => {


      sql(`
        delete from public.agent_inbox_items where organization_id = '${ORG_GATE}';
        insert into public.agent_inbox_items (organization_id, kind, severity, title, ref_kind, ref_id)
        values ('${ORG_GATE}', 'budget_exceeded', 'critical', 'aceso', 'ai_budget', '${ORG_GATE}'),
               ('${ORG_GATE}', 'budget_warning', 'warn', 'aceso', 'ai_budget', '${ORG_GATE}');
        update public.ai_budgets set monthly_limit_cents = 100000 where organization_id = '${ORG_GATE}';
      `);
      expect(itemsAbertos(ORG_GATE, "budget_exceeded")).toBe(1);
      runGate(ORG_GATE);
      expect(
        itemsAbertos(ORG_GATE, "budget_exceeded"),
        "o admin subiu o teto e o alerta de 'IA parada' continuou aceso",
      ).toBe(0);
      expect(itemsAbertos(ORG_GATE, "budget_warning")).toBe(0);
    });

    it("ceiling below the floor DOES NOT open warning — and depicts whatever is open", () => {
      sql(`
        delete from public.agent_inbox_items where organization_id = '${ORG_GATE}';
        delete from public.llm_calls where organization_id = '${ORG_GATE}';
        update public.ai_budgets set monthly_limit_cents = 0, enforcement_mode = 'avisar'
         where organization_id = '${ORG_GATE}';
      `);
      runGate(ORG_GATE);
      expect(
        itemsAbertos(ORG_GATE, "budget_warning"),
        "aviso aberto com gasto zero e teto zero — permanente, falso, e irretratável",
      ).toBe(0);

      sql(
        `insert into public.agent_inbox_items (organization_id, kind, severity, title, ref_kind, ref_id)
         values ('${ORG_GATE}', 'budget_warning', 'warn', 'herdado', 'ai_budget', '${ORG_GATE}');`,
      );
      runGate(ORG_GATE);
      expect(
        itemsAbertos(ORG_GATE, "budget_warning"),
        "o teto sumiu e o aviso ficou aceso sem nada que possa reabri-lo nem fechá-lo",
      ).toBe(0);
    });
  });
});
