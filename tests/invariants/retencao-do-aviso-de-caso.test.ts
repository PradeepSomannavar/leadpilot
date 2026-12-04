import { beforeAll, describe, expect, it } from "vitest";

import { sql } from "./psql-transporte";

const ORG = "02920002-0000-4000-8000-000000000001";
const SESSION = "02920002-2222-4000-8000-000000000001";
const CONTACT = "02920002-3333-4000-8000-000000000001";
const CONVERSATION = "02920002-4444-4000-8000-000000000001";
const CASE = "02920002-5555-4000-8000-000000000001";

function value(query: string): number {
  const output = sql(query).trim().split("\n").at(-1) ?? "";
  if (!/^-?\d+$/.test(output)) throw new Error(`saída inesperada do psql: ${output}`);
  return Number(output);
}

function howmanyRestam(): number {
  return value(
    `select count(*) from public.entregas_de_aviso_de_caso where organization_id = '${ORG}';`,
  );
}

function seed(howmany: number, ageDays: number): void {
  sql(`
    delete from public.entregas_de_aviso_de_caso where organization_id = '${ORG}';
    insert into public.entregas_de_aviso_de_caso
      (organization_id, case_id, destino, channel_session_id, status, created_at)
    select '${ORG}', '${CASE}', '+55319' || lpad(i::text, 8, '0'), '${SESSION}', 'enviado',
           now() - make_interval(days => ${ageDays})
      from generate_series(1, ${howmany}) as i;
  `);
}

beforeAll(() => {
  sql(`
    insert into public.organizations (id, slug, legal_name, display_name)
      values ('${ORG}', 'aviso-0292-retencao', 'Aviso 0292 Retencao', 'Aviso 0292 Retencao')
      on conflict do nothing;
    do $seed$ begin
      insert into public.channel_sessions (id, organization_id, waha_session_name, webhook_secret_encrypted)
        values ('${SESSION}', '${ORG}', 'aviso-0292-retencao', '\\x00'::bytea);
    exception when unique_violation then null; end $seed$;
    insert into public.contacts (id, organization_id, display_name)
      values ('${CONTACT}', '${ORG}', 'Aviso 0292 Retencao Contato') on conflict do nothing;
    insert into public.conversations (id, organization_id, contact_id, channel_session_id, status)
      values ('${CONVERSATION}', '${ORG}', '${CONTACT}', '${SESSION}', 'open') on conflict do nothing;
    insert into public.agent_cases (id, organization_id, conversation_id, status, source, title, summary, blocker)
      values ('${CASE}', '${ORG}', '${CONVERSATION}', 'awaiting_human', 'agent', 'Aviso 0292 Retencao Caso', 'resumo do caso', 'o que travou')
      on conflict do nothing;
  `);
});

describe("0292 — fn_expurgar_avisos_de_caso_vencidos", () => {
  it("POSITIVE CONTROL: the function exists and returns an integer", () => {


    expect(value(`select public.fn_expurgar_avisos_de_caso_vencidos(180, 100)`)).toBeGreaterThanOrEqual(0);
  });

  it("deletes what is more than 180 days old and DOES NOT touch what is recent", () => {
    seed(3, 400);
    sql(`
      insert into public.entregas_de_aviso_de_caso
        (organization_id, case_id, destino, channel_session_id, status, created_at)
      values ('${ORG}', '${CASE}', '+5531900000999', '${SESSION}', 'enviado', now() - interval '10 days');
    `);


    expect(value(`select public.fn_expurgar_avisos_de_caso_vencidos(null, 1000)`)).toBe(3);
    expect(howmanyRestam()).toBe(1);
  });

  it("THE FLOOR IS GOOD FOR THOSE WHO CALL: asking for 1 day does not erase what has 10", () => {
    seed(2, 10);
    expect(
      value(`select public.fn_expurgar_avisos_de_caso_vencidos(1, 1000)`),
      "o piso de 30 dias foi ignorado — o knob do operador virou apagador de rastro recente",
    ).toBe(0);
    expect(howmanyRestam()).toBe(2);
  });

  it("THE LOT IS RESPECTED: 5 wins with limit 2 erase 2", () => {
    seed(5, 400);
    expect(value(`select public.fn_expurgar_avisos_de_caso_vencidos(180, 2)`)).toBe(2);
    expect(howmanyRestam()).toBe(3);
  });

  it("deletes the DELIVERY and not the case — the service survives the pruning of the notice", () => {
    seed(2, 400);
    value(`select public.fn_expurgar_avisos_de_caso_vencidos(180, 1000)`);
    expect(
      value(`select count(*) from public.agent_cases where id = '${CASE}'`),
      "o expurgo do registro de entrega levou o caso junto",
    ).toBe(1);
  });
});
