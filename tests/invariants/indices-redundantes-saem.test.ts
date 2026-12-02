import { readFileSync } from "node:fs";
import { join } from "node:path";

import { describe, expect, it } from "vitest";

import { lastLine, sql } from "./gov-helpers";

const BASELINE = readFileSync(join(process.cwd(), "supabase", "baseline.sql"), "utf8");


function blockOf0259(): string {
  const label = "-- ---- três índices que não pagam o próprio aluguel (migration 0259) ----";
  const start = BASELINE.indexOf(label);
  if (start === -1) throw new Error("rótulo da 0259 não encontrado no baseline");
  const end = BASELINE.indexOf("\n-- ---- ", start + label.length);
  if (end === -1) throw new Error("fim do bloco da 0259 não encontrado");
  return BASELINE.slice(start, end);
}


function creationCondicionalOf0127(): string {
  const m = /do \$\$\s*begin\s*if not exists \([^;]*?ai_models_unique[\s\S]*?create unique index if not exists ai_models_provider_model_unique[\s\S]*?end \$\$;/.exec(
    BASELINE,
  );
  if (!m) throw new Error("criação condicional de ai_models_provider_model_unique não encontrada");
  return m[0];
}


function existing(names: string[]): string {
  const list = names.map((n) => `'${n}'`).join(",");
  return `select coalesce(string_agg(indexname, ',' order by indexname), '') from pg_indexes
            where schemaname = 'public' and indexname in (${list});`;
}

function lastRowUndone(body: string): string {
  return lastLine(sql(`begin;\n${body}\nrollback;`).replace(/\nROLLBACK$/, ""));
}

const REDUNDANTES = [
  "ai_models_provider_model_unique",
  "calendar_connections_org_pessoa_idx",
  "idx_crm_lead_links_lead",
];

describe("migration 0259: redundant indexes leave", () => {
  it("after install + update, the three do not exist and the replacements are standing", () => {
    expect(lastLine(sql(existing(REDUNDANTES))), "sobrou índice redundante").toBe("");
    expect(
      lastLine(
        sql(
          existing(["ai_models_unique", "calendar_connections_conta_key", "uniq_crm_lead_links_lead_target_link"]),
        ),
      ),
    ).toBe("ai_models_unique,calendar_connections_conta_key,uniq_crm_lead_links_lead_target_link");
  });

  it("the catalog upsert continues to be served by the constraint (on conflict (provider, model_id))", () => {
    const output = lastRowUndone(`
      insert into public.ai_models (provider, model_id, display_name)
        values ('inv-0259', 'modelo-0259', 'x') on conflict (provider, model_id) do nothing;
      insert into public.ai_models (provider, model_id, display_name)
        values ('inv-0259', 'modelo-0259', 'x') on conflict (provider, model_id) do nothing;
      select count(*) from public.ai_models where provider = 'inv-0259';
    `);
    expect(output).toBe("1");
  });

  describe("each drop checks the replacement before (the block re-applied in a clone)", () => {
    const cases = [
      {
        nome: "crm_lead_links: sem o unique largo, o de uma coluna FICA",
        recriaMenor: "create index idx_crm_lead_links_lead on public.crm_lead_links (lead_id);",
        tiraSubstituto: "drop index public.uniq_crm_lead_links_lead_target_link;",
        menor: "idx_crm_lead_links_lead",
      },
      {
        nome: "calendar_connections: sem a conta_key, o de (org, pessoa) FICA",
        recriaMenor:
          "create index calendar_connections_org_pessoa_idx on public.calendar_connections (organization_id, user_id);",
        tiraSubstituto: "drop index public.calendar_connections_conta_key;",
        menor: "calendar_connections_org_pessoa_idx",
      },
      {
        nome: "ai_models: sem a constraint, o índice único da 0127 FICA",
        recriaMenor:
          "create unique index ai_models_provider_model_unique on public.ai_models (provider, model_id);",
        tiraSubstituto: "alter table public.ai_models drop constraint ai_models_unique;",
        menor: "ai_models_provider_model_unique",
      },
    ];

    for (const c of cases) {
      it(c.nome, () => {
        const withoutSubstitute = lastRowUndone(`
          ${c.recriaMenor}
          ${c.tiraSubstituto}
          ${blockOf0259()}
          ${existing([c.menor])}
        `);
        expect(withoutSubstitute, "o bloco derrubou o único índice").toBe(c.menor);



        const withSubstitute = lastRowUndone(`
          ${c.recriaMenor}
          ${blockOf0259()}
          ${existing([c.menor])}
        `);
        expect(withSubstitute, "o bloco não derrubou o redundante").toBe("");
      });
    }
  });

  it("the 0127 block only creates the index where the constraint is missing", () => {
    const withConstraint = lastRowUndone(`
      ${creationCondicionalOf0127()}
      ${existing(["ai_models_provider_model_unique"])}
    `);
    expect(withConstraint, "construiu o índice ao lado da constraint").toBe("");

    const withoutConstraint = lastRowUndone(`
      alter table public.ai_models drop constraint ai_models_unique;
      ${creationCondicionalOf0127()}
      ${existing(["ai_models_provider_model_unique"])}
    `);
    expect(withoutConstraint, "sem a constraint, a unicidade sumiu").toBe("ai_models_provider_model_unique");
  });
});
