import { readFileSync } from "node:fs";
import { join } from "node:path";

import { beforeAll, describe, expect, it } from "vitest";

import { motivoDoErro, sql } from "./psql-transporte";

const ORG = "0766aa00-0000-4000-8000-000000000001";
const ORG_SHORT = "0766aa00-0000-4000-8000-000000000002";
const ORG_DISABLED = "0766aa00-0000-4000-8000-000000000003";
const ORGS = [ORG, ORG_SHORT, ORG_DISABLED];

const SESSION = "0766aa00-1111-4000-8000-00000000000";
const CONTACT = "0766aa00-2222-4000-8000-00000000000";
const CONVERSATION = "0766aa00-3333-4000-8000-00000000000";

const CASE_NEW = "0766aa00-4444-4000-8000-000000000001";
const CASE_25_H = "0766aa00-4444-4000-8000-000000000002";
const CASE_1_NOTICE_30_H = "0766aa00-4444-4000-8000-000000000003";
const CASE_1_NOTICE_49_H = "0766aa00-4444-4000-8000-000000000004";
const CASE_IN_CEILING = "0766aa00-4444-4000-8000-000000000005";
const CASE_ORG_SHORT = "0766aa00-4444-4000-8000-000000000006";
const CASE_ORG_DISABLED = "0766aa00-4444-4000-8000-000000000007";
const CASE_THAT_RETURNS = "0766aa00-4444-4000-8000-000000000008";
const CASE_OF_BACKFILL = "0766aa00-4444-4000-8000-000000000009";

const MIGRATION = join(
  process.cwd(),
  "supabase",
  "migrations",
  "20261024085228_0766_lembretes_de_caso_parado.sql",
);


function last(output: string): string {
  return output.split("\n").at(-1)?.trim() ?? "";
}


function expired(): string[] {
  const output = sql(`
    select id from public.fn_casos_parados_para_lembrar(1000)
     where organization_id in (${ORGS.map((o) => `'${o}'`).join(",")})
     order by id;`);
  return output ? output.split("\n").map((l) => l.trim()) : [];
}

function column(caseItem: string, expr: string): string {
  return last(sql(`select (${expr})::text from public.agent_cases where id = '${caseItem}';`));
}


function waitAgo(caseItem: string, hours: number, charges: number): void {
  sql(`update public.agent_cases
          set espera_desde = now() - interval '${hours} hours', cobrancas_na_espera = ${charges}
        where id = '${caseItem}';`);
}

beforeAll(() => {
  const n = [1, 2, 3];
  sql(`
    insert into public.organizations (id, slug, legal_name, display_name) values
      ('${ORG}', 'inv-0766-a', 'Invariante 0766 A', 'Invariante 0766 A'),
      ('${ORG_SHORT}', 'inv-0766-b', 'Invariante 0766 B', 'Invariante 0766 B'),
      ('${ORG_DISABLED}', 'inv-0766-c', 'Invariante 0766 C', 'Invariante 0766 C')
      on conflict do nothing;
    update public.organizations set lembrete_caso_intervalo_horas = 2, lembrete_caso_teto = 1 where id = '${ORG_SHORT}';
    update public.organizations set lembrete_caso_ligado = false where id = '${ORG_DISABLED}';

    ${n
      .map(
        (i) => `
    do $s$ begin
      insert into public.channel_sessions (id, organization_id, waha_session_name, webhook_secret_encrypted)
        values ('${SESSION}${i}', '${ORGS[i - 1]}', 'inv-0766-${i}', '\\x00'::bytea);
    exception when unique_violation then null; end $s$;
    insert into public.contacts (id, organization_id, display_name)
      values ('${CONTACT}${i}', '${ORGS[i - 1]}', 'Invariante 0766 Contato ${i}') on conflict do nothing;
    insert into public.conversations (id, organization_id, contact_id, channel_session_id, status)
      values ('${CONVERSATION}${i}', '${ORGS[i - 1]}', '${CONTACT}${i}', '${SESSION}${i}', 'open') on conflict do nothing;`,
      )
      .join("\n")}

    insert into public.agent_cases (id, organization_id, conversation_id, status, source, title, summary, blocker) values
      ('${CASE_NEW}',          '${ORG}',           '${CONVERSATION}1', 'awaiting_human', 'agent', 'novo', 'r', 'b'),
      ('${CASE_25_H}',           '${ORG}',           '${CONVERSATION}1', 'awaiting_human', 'agent', '25h', 'r', 'b'),
      ('${CASE_1_NOTICE_30_H}',   '${ORG}',           '${CONVERSATION}1', 'awaiting_human', 'agent', '1 aviso 30h', 'r', 'b'),
      ('${CASE_1_NOTICE_49_H}',   '${ORG}',           '${CONVERSATION}1', 'awaiting_human', 'agent', '1 aviso 49h', 'r', 'b'),
      ('${CASE_IN_CEILING}',       '${ORG}',           '${CONVERSATION}1', 'awaiting_human', 'agent', 'no teto', 'r', 'b'),
      ('${CASE_ORG_SHORT}',     '${ORG_SHORT}',     '${CONVERSATION}2', 'awaiting_human', 'agent', 'org curta', 'r', 'b'),
      ('${CASE_ORG_DISABLED}', '${ORG_DISABLED}', '${CONVERSATION}3', 'awaiting_human', 'agent', 'desligada', 'r', 'b'),
      ('${CASE_THAT_RETURNS}',     '${ORG}',           '${CONVERSATION}1', 'awaiting_human', 'agent', 'volta', 'r', 'b'),
      ('${CASE_OF_BACKFILL}',   '${ORG}',           '${CONVERSATION}1', 'awaiting_human', 'agent', 'backfill', 'r', 'b')
      on conflict do nothing;
  `);
});

describe("0766 — stuck case reminder, measured in real Postgres", () => {
  it("1. the case that is born waiting for the team starts counting now, with zero warnings", () => {
    expect(column(CASE_NEW, "espera_desde > now() - interval '5 minutes'")).toBe("true");
    expect(column(CASE_NEW, "cobrancas_na_espera")).toBe("0");
    expect(expired()).not.toContain(CASE_NEW);
  });

  it("2. warning N expires in wait_since + N × interval, not before", () => {
    waitAgo(CASE_25_H, 25, 0);
    waitAgo(CASE_1_NOTICE_30_H, 30, 1);
    waitAgo(CASE_1_NOTICE_49_H, 49, 1);

    const v = expired();
    expect(v).toContain(CASE_25_H);

    expect(v).not.toContain(CASE_1_NOTICE_30_H);
    expect(v).toContain(CASE_1_NOTICE_49_H);
    expect(
      last(sql(`select teto from public.fn_casos_parados_para_lembrar(1000) where id = '${CASE_25_H}';`)),
    ).toBe("3");
  });

  it("3. ceiling, on/off and interval are those of the organization", () => {
    waitAgo(CASE_IN_CEILING, 500, 3);
    waitAgo(CASE_ORG_SHORT, 3, 0);
    waitAgo(CASE_ORG_DISABLED, 500, 0);

    const v = expired();
    expect(v).not.toContain(CASE_IN_CEILING);

    expect(v).toContain(CASE_ORG_SHORT);
    expect(v).not.toContain(CASE_ORG_DISABLED);


    waitAgo(CASE_ORG_SHORT, 500, 1);
    expect(expired()).not.toContain(CASE_ORG_SHORT);
  });

  it("4. the case that goes to the customer and returns gets a new clock and roof; the total of life remains", () => {
    sql(`update public.agent_cases set followup_attempts = 3 where id = '${CASE_THAT_RETURNS}';`);
    waitAgo(CASE_THAT_RETURNS, 200, 3);
    expect(expired()).not.toContain(CASE_THAT_RETURNS);

    sql(`update public.agent_cases set status = 'awaiting_lead' where id = '${CASE_THAT_RETURNS}';`);
    sql(`update public.agent_cases set status = 'awaiting_human' where id = '${CASE_THAT_RETURNS}';`);

    expect(column(CASE_THAT_RETURNS, "espera_desde > now() - interval '5 minutes'")).toBe("true");
    expect(column(CASE_THAT_RETURNS, "cobrancas_na_espera")).toBe("0");
    expect(column(CASE_THAT_RETURNS, "followup_attempts")).toBe("3");


    sql(`update public.agent_cases set espera_desde = now() - interval '25 hours' where id = '${CASE_THAT_RETURNS}';`);
    expect(expired()).toContain(CASE_THAT_RETURNS);
  });

  it("5. charging only changes the counters and does not move the clock", () => {
    waitAgo(CASE_25_H, 25, 0);
    const before = column(CASE_25_H, "espera_desde");
    sql(`update public.agent_cases
            set followup_attempts = followup_attempts + 1, cobrancas_na_espera = 1
          where id = '${CASE_25_H}' and status = 'awaiting_human';`);
    expect(column(CASE_25_H, "espera_desde")).toBe(before);
    expect(column(CASE_25_H, "cobrancas_na_espera")).toBe("1");


    sql(`update public.agent_cases set status = 'awaiting_human' where id = '${CASE_25_H}';`);
    expect(column(CASE_25_H, "espera_desde")).toBe(before);
  });

  it("6. update backfill starts at now() and inherits the warnings already given", () => {

    sql(`update public.agent_cases set espera_desde = null, cobrancas_na_espera = 0, followup_attempts = 2
          where id = '${CASE_OF_BACKFILL}';`);
    waitAgo(CASE_25_H, 25, 1);
    const clockOfWhoAlreadyHad = column(CASE_25_H, "espera_desde");

    const text = readFileSync(MIGRATION, "utf8");
    const backfill = text.match(/update public\.agent_cases\s+set espera_desde = now\(\),[\s\S]*?;/)?.[0];
    expect(backfill, "INSTRUMENTO: o backfill não foi achado na migration").toBeTruthy();
    sql(backfill as string);

    expect(column(CASE_OF_BACKFILL, "espera_desde > now() - interval '5 minutes'")).toBe("true");
    expect(column(CASE_OF_BACKFILL, "cobrancas_na_espera")).toBe("2");
    expect(expired()).not.toContain(CASE_OF_BACKFILL);

    expect(column(CASE_25_H, "espera_desde")).toBe(clockOfWhoAlreadyHad);
  });

  it("7. The cadence band is held by the bench", () => {
    for (const assignment of [
      "lembrete_caso_intervalo_horas = 0",
      "lembrete_caso_intervalo_horas = 169",
      "lembrete_caso_teto = 0",
      "lembrete_caso_teto = 11",
    ]) {
      let reason = "";
      try {
        sql(`update public.organizations set ${assignment} where id = '${ORG}';`);
      } catch (e) {
        reason = motivoDoErro(e);
      }
      expect(reason, assignment).toMatch(/organizations_lembrete_caso_(intervalo|teto)_check/);
    }
  });

  it("8. the function cannot be accessed by the anon key or by anyone who is logged in", () => {
    const row = last(
      sql(`select string_agg(r || '=' || has_function_privilege(r, 'public.fn_casos_parados_para_lembrar(integer)', 'execute')::text, ',' order by r)
             from unnest(array['anon','authenticated','service_role']) r;`),
    );
    expect(row).toBe("anon=false,authenticated=false,service_role=true");
  });
});
