import { beforeAll, describe, expect, it } from "vitest";

import { sql } from "./psql-transporte";

const ORG = "02910002-0000-4000-8000-000000000001";
const SESSION = "02910002-2222-4000-8000-000000000001";
const CONTACT = "02910002-3333-4000-8000-000000000001";
const CONVERSATION = "02910002-4444-4000-8000-000000000001";

function value(query: string): number {
  const output = sql(query).trim().split("\n").at(-1) ?? "";
  if (!/^-?\d+$/.test(output)) throw new Error(`saída inesperada do psql: ${output}`);
  return Number(output);
}

function howmanyRestam(): number {
  return value(
    `select count(*) from public.passagens_de_atendimento where organization_id = '${ORG}';`,
  );
}


function seed(howmany: number, ageDays: number, recognized: boolean): void {
  sql(`
    delete from public.passagens_de_atendimento where organization_id = '${ORG}';
    insert into public.passagens_de_atendimento
      (organization_id, contact_id, conversation_id, motor, origem, motivo_codigo,
       body, criado_em, reconhecido_em)
    select '${ORG}', '${CONTACT}', '${CONVERSATION}', 'engine', 'pedido_explicito',
           'requested_human', 'briefing nº ' || i,
           now() - make_interval(days => ${ageDays}),
           ${recognized ? `now() - make_interval(days => ${ageDays})` : "null"}
      from generate_series(1, ${howmany}) as i;
  `);
}

beforeAll(() => {
  sql(`
    insert into public.organizations (id, slug, legal_name, display_name)
      values ('${ORG}', 'passagem-0291-retencao', 'Passagem 0291 Retencao', 'Passagem 0291 Retencao')
      on conflict do nothing;
    do $seed$ begin
      insert into public.channel_sessions (id, organization_id, waha_session_name, webhook_secret_encrypted)
        values ('${SESSION}', '${ORG}', 'passagem-0291-retencao', '\\x00'::bytea);
    exception when unique_violation then null; end $seed$;
    insert into public.contacts (id, organization_id, display_name)
      values ('${CONTACT}', '${ORG}', 'Passagem 0291 Retencao Contato') on conflict do nothing;
    insert into public.conversations (id, organization_id, contact_id, channel_session_id, status)
      values ('${CONVERSATION}', '${ORG}', '${CONTACT}', '${SESSION}', 'open') on conflict do nothing;
  `);
});

describe("0291 — fn_expurgar_expired_tickets", () => {
  it("POSITIVE CONTROL: the function exists and returns an integer", () => {


    expect(value(`select public.fn_expurgar_passagens_vencidas(1825, 100)`)).toBeGreaterThanOrEqual(0);
  });

  it("deletes what has passed 1825 days and DOES NOT touch what is recent", () => {
    seed(3, 2000, true);
    sql(`
      insert into public.passagens_de_atendimento
        (organization_id, contact_id, conversation_id, motor, origem, motivo_codigo,
         body, criado_em, reconhecido_em)
      values ('${ORG}', '${CONTACT}', '${CONVERSATION}', 'engine', 'pedido_explicito',
              'requested_human', 'recente', now() - interval '10 days', now());
    `);


    expect(value(`select public.fn_expurgar_passagens_vencidas(null, 1000)`)).toBe(3);
    expect(howmanyRestam()).toBe(1);
  });

  it("UNRECOGNIZED PASSAGE IS NEVER DELETED, at any age", () => {
    seed(4, 3650, false);
    expect(
      value(`select public.fn_expurgar_passagens_vencidas(90, 1000)`),
      "o expurgo apagou passagem que ninguém reconheceu — uma pendência sumiu do sistema",
    ).toBe(0);
    expect(howmanyRestam()).toBe(4);
  });

  it("THE FLOOR IS GOOD FOR THOSE WHO CALL: asking for 1 day does not erase what has 30", () => {
    seed(2, 30, true);
    expect(
      value(`select public.fn_expurgar_passagens_vencidas(1, 1000)`),
      "o piso de 90 dias foi ignorado — o knob do operador virou apagador de rastro recente",
    ).toBe(0);
    expect(howmanyRestam()).toBe(2);
  });

  it("the floor does NOT prevent legitimate purging (the reciprocal)", () => {
    seed(2, 120, true);
    expect(value(`select public.fn_expurgar_passagens_vencidas(1, 1000)`)).toBe(2);
    expect(howmanyRestam()).toBe(0);
  });

  it("BATCH is respected — cron drains in rounds, not all at once", () => {
    seed(5, 2000, true);
    expect(value(`select public.fn_expurgar_passagens_vencidas(1825, 2)`)).toBe(2);
    expect(howmanyRestam()).toBe(3);
    expect(value(`select public.fn_expurgar_passagens_vencidas(1825, 2)`)).toBe(2);
    expect(value(`select public.fn_expurgar_passagens_vencidas(1825, 2)`)).toBe(1);
    expect(howmanyRestam()).toBe(0);
  });

  it("`anon` and `authenticated` DO NOT perform the function", () => {
    const permissions = sql(`
      select coalesce(string_agg(grantee, ',' order by grantee), '<nenhum>')
        from information_schema.role_routine_grants
       where routine_schema = 'public'
         and routine_name = 'fn_expurgar_passagens_vencidas'
         and privilege_type = 'EXECUTE';
    `)
      .trim()
      .split("\n")
      .at(-1);
    expect(permissions, "sonda cega: nenhum grant lido da função").not.toBe("");
    expect(permissions).not.toContain("anon");
    expect(permissions).not.toContain("authenticated");
    expect(permissions).toContain("service_role");
  });
});
