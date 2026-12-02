import { beforeAll, describe, expect, it } from "vitest";

import { sql } from "./psql-transporte";

const ORG = "02810002-0000-4000-8000-000000000001";
const SESSION = "02810002-2222-4000-8000-000000000001";
const CONTACT = "02810002-3333-4000-8000-000000000001";
const CONVERSATION = "02810002-4444-4000-8000-000000000001";
const CASE = "02810002-5555-4000-8000-000000000001";

function value(query: string): number {
  const output = sql(query).trim().split("\n").at(-1) ?? "";
  if (!/^-?\d+$/.test(output)) throw new Error(`saída inesperada do psql: ${output}`);
  return Number(output);
}

function howmanyRestam(): number {
  return value(
    `select count(*) from public.agent_case_chat_messages where organization_id = '${ORG}';`,
  );
}


function seed(howmany: number, ageDays: number): void {
  sql(`
    delete from public.agent_case_chat_messages where organization_id = '${ORG}';
    insert into public.agent_case_chat_messages
      (organization_id, case_id, conversation_id, contact_id, turn_id, author_kind, body, created_at)
    select '${ORG}', '${CASE}', '${CONVERSATION}', '${CONTACT}', gen_random_uuid(), 'human',
           'deliberação nº ' || i, now() - make_interval(days => ${ageDays})
      from generate_series(1, ${howmany}) as i;
  `);
}

beforeAll(() => {
  sql(`
    insert into public.organizations (id, slug, legal_name, display_name)
      values ('${ORG}', 'chat-0281-retencao', 'Chat 0281 Retencao', 'Chat 0281 Retencao')
      on conflict do nothing;
    do $seed$ begin
      insert into public.channel_sessions (id, organization_id, waha_session_name, webhook_secret_encrypted)
        values ('${SESSION}', '${ORG}', 'chat-0281-retencao', '\\x00'::bytea);
    exception when unique_violation then null; end $seed$;
    insert into public.contacts (id, organization_id, display_name)
      values ('${CONTACT}', '${ORG}', 'Chat 0281 Retencao Contato') on conflict do nothing;
    insert into public.conversations (id, organization_id, contact_id, channel_session_id, status)
      values ('${CONVERSATION}', '${ORG}', '${CONTACT}', '${SESSION}', 'open') on conflict do nothing;
    insert into public.agent_cases (id, organization_id, conversation_id, title, summary, blocker)
      values ('${CASE}', '${ORG}', '${CONVERSATION}', 'Caso da retenção', 'Resumo', 'Bloqueio')
      on conflict do nothing;
  `);
});

describe("0281 — fn_expurgar_conversa_do_caso_vancida", () => {
  it("POSITIVE CONTROL: the function exists and returns an integer", () => {


    expect(value(`select public.fn_expurgar_conversa_do_caso_vencida(365, 100)`)).toBeGreaterThanOrEqual(0);
  });

  it("deletes what has passed 365 days and DOES NOT touch what is recent", () => {
    seed(3, 400);
    sql(`
      insert into public.agent_case_chat_messages
        (organization_id, case_id, conversation_id, contact_id, turn_id, author_kind, body, created_at)
      select '${ORG}', '${CASE}', '${CONVERSATION}', '${CONTACT}', gen_random_uuid(), 'human',
             'recente', now() - interval '10 days';
    `);


    expect(value(`select public.fn_expurgar_conversa_do_caso_vencida(null, 1000)`)).toBe(3);
    expect(howmanyRestam()).toBe(1);
  });

  it("THE FLOOR IS GOOD FOR THOSE WHO CALL: asking for 1 day does not erase what has 30", () => {
    seed(2, 30);
    expect(
      value(`select public.fn_expurgar_conversa_do_caso_vencida(1, 1000)`),
      "o piso de 90 dias foi ignorado — o knob do operador virou apagador de rastro recente",
    ).toBe(0);
    expect(howmanyRestam()).toBe(2);
  });

  it("the floor does NOT prevent legitimate purging (the reciprocal)", () => {


    seed(2, 120);
    expect(value(`select public.fn_expurgar_conversa_do_caso_vencida(1, 1000)`)).toBe(2);
    expect(howmanyRestam()).toBe(0);
  });

  it("BATCH is respected — cron drains in rounds, not all at once", () => {
    seed(5, 400);
    expect(value(`select public.fn_expurgar_conversa_do_caso_vencida(365, 2)`)).toBe(2);
    expect(howmanyRestam()).toBe(3);
    expect(value(`select public.fn_expurgar_conversa_do_caso_vencida(365, 2)`)).toBe(2);
    expect(value(`select public.fn_expurgar_conversa_do_caso_vencida(365, 2)`)).toBe(1);
    expect(howmanyRestam()).toBe(0);
  });

  it("`anon` and `authenticated` DO NOT perform the function", () => {
    const permissions = sql(`
      select coalesce(string_agg(grantee, ',' order by grantee), '<nenhum>')
        from information_schema.role_routine_grants
       where routine_schema = 'public'
         and routine_name = 'fn_expurgar_conversa_do_caso_vencida'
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
