import { beforeAll, describe, expect, it } from "vitest";

import { motivoDoErro, sql } from "./psql-transporte";

const ORG = "92280000-0000-4000-8000-000000000001";
const ORG_B = "92280000-0000-4000-8000-000000000002";
const ADMIN = "92280000-1111-4000-8000-000000000001";
const ATTENDANT = "92280000-1111-4000-8000-000000000002";
const ADMIN_B = "92280000-1111-4000-8000-000000000003";
const SESSIONA = "92280000-2222-4000-8000-000000000001";
const AG = "92280000-3333-4000-8000-000000000001";
const START = "2026-11-10T17:00:00Z";

function member(userId: string): string {
  return `set role authenticated;
    select set_config('request.jwt.claims', '{"sub":"${userId}"}', false);`;
}

function errorOf(command: string): string {
  try {
    sql(command);
    return "";
  } catch (e) {
    return motivoDoErro(e);
  }
}

function value(query: string): string {
  return (sql(query).trim().split("\n").at(-1) ?? "").trim();
}

const reminder = (step: number, start: string) =>
  `insert into public.entregas_de_aviso_de_agendamento
     (organization_id, tipo, appointment_id, alvo, destino, channel_session_id, degrau_minutos, inicio_lembrado, status)
   values ('${ORG}', 'lembrete', '${AG}', 'numero', '+5519971636881', '${SESSIONA}', ${step}, '${start}', 'pendente');`;

beforeAll(() => {
  sql(`
    insert into auth.users (id, email) values
      ('${ADMIN}',     'lembrete-9326-admin-a@invariant.test'),
      ('${ATTENDANT}', 'lembrete-9326-agent-a@invariant.test'),
      ('${ADMIN_B}',     'lembrete-9326-admin-b@invariant.test')
      on conflict do nothing;

    insert into public.organizations (id, slug, legal_name, display_name) values
      ('${ORG}', 'lembrete-9326-a', 'Lembrete 9326 A', 'Lembrete 9326 A'),
      ('${ORG_B}', 'lembrete-9326-b', 'Lembrete 9326 B', 'Lembrete 9326 B')
      on conflict do nothing;

    insert into public.user_organizations (user_id, organization_id, role, accepted_at) values
      ('${ADMIN}',     '${ORG}', 'admin', now()),
      ('${ATTENDANT}', '${ORG}', 'agent', now()),
      ('${ADMIN_B}',     '${ORG_B}', 'admin', now())
      on conflict do nothing;

    do $seed$ begin
      insert into public.channel_sessions (id, organization_id, waha_session_name, webhook_secret_encrypted)
        values ('${SESSIONA}', '${ORG}', 'lembrete-9326-a', '\\x00'::bytea);
    exception when unique_violation then null; end $seed$;

    insert into public.config_aviso_de_caso (organization_id, channel_session_id, telefone_destino, ligado)
      values ('${ORG}', '${SESSIONA}', '+5519971636881', true)
      on conflict (organization_id) do nothing;
    insert into public.config_aviso_de_agendamento (organization_id, usa_numero_do_aviso_de_caso, ligado)
      values ('${ORG}', true, true), ('${ORG_B}', true, true)
      on conflict (organization_id) do nothing;

    insert into public.calendar_appointments (id, organization_id, title, starts_at, ends_at, status)
      values ('${AG}', '${ORG}', 'Reunião comercial 9326', '${START}', '${START}'::timestamptz + interval '30 min', 'confirmed')
      on conflict (id) do nothing;
  `);
});

describe("9326 — choice is born disconnected", () => {
  it("existing configuration gains `lembrar_antes = false`", () => {
    expect(value(`select lembrar_antes from public.config_aviso_de_agendamento where organization_id = '${ORG}'`)).toMatch(
      /^(f|false)$/,
    );
  });
});

describe("9326 — the method of delivery", () => {
  it("POSITIVE CONTROL: full reminder is accepted", () => {
    expect(errorOf(reminder(1440, START))).toBe("");
  });

  it("reminder without step or start is refused", () => {
    expect(
      errorOf(`insert into public.entregas_de_aviso_de_agendamento (organization_id, tipo, appointment_id, destino, inicio_lembrado)
              values ('${ORG}', 'lembrete', '${AG}', '+5519971636881', '${START}');`),
    ).toMatch(/forma_check|violates/i);
    expect(
      errorOf(`insert into public.entregas_de_aviso_de_agendamento (organization_id, tipo, appointment_id, destino, degrau_minutos)
              values ('${ORG}', 'lembrete', '${AG}', '+5519971636881', 60);`),
    ).toMatch(/forma_check|violates/i);
  });

  it("step outside the range is refused", () => {
    expect(errorOf(reminder(0, START))).toMatch(/degrau_check|violates/i);
  });

  it("the abstract remains accepted, and does not accept a step", () => {
    expect(
      errorOf(`insert into public.entregas_de_aviso_de_agendamento (organization_id, tipo, dia, destino)
              values ('${ORG}', 'resumo', '2026-11-09', '+5519971636881');`),
    ).toBe("");
    expect(
      errorOf(`insert into public.entregas_de_aviso_de_agendamento (organization_id, tipo, dia, destino, degrau_minutos)
              values ('${ORG}', 'resumo', '2026-11-08', '+5519971636881', 60);`),
    ).toMatch(/forma_check|violates/i);
  });
});

describe("9326 — without double notice, with rescheduling", () => {
  it("the same rung from the same start is declined by the single key", () => {
    sql(reminder(60, START));
    expect(errorOf(reminder(60, START))).toMatch(/lembrete_unico|duplicate key/i);
  });

  it("the same step as a NEW start (remark) is accepted", () => {
    expect(errorOf(reminder(60, "2026-11-12T17:00:00Z"))).toBe("");
  });
});

describe("9326 — the writing gate of choice", () => {
  const setValue = (org: string, v: boolean) =>
    `select public.fn_definir_lembrete_do_aviso_de_agendamento('${org}', ${v});`;

  it("POSITIVE CONTROL: the admin calls, and only his organization line changes", () => {
    sql(`${member(ADMIN)}\n${setValue(ORG, true)}`);
    expect(value(`select lembrar_antes from public.config_aviso_de_agendamento where organization_id = '${ORG}'`)).toMatch(
      /^(t|true)$/,
    );
    expect(value(`select lembrar_antes from public.config_aviso_de_agendamento where organization_id = '${ORG_B}'`)).toMatch(
      /^(f|false)$/,
    );
  });

  it("the neighbor's admin doesn't connect to A's", () => {
    expect(errorOf(`${member(ADMIN_B)}\n${setValue(ORG, false)}`)).toMatch(/aviso_de_agendamento_forbidden/i);
  });

  it("`agent` is refused", () => {
    expect(errorOf(`${member(ATTENDANT)}\n${setValue(ORG, false)}`)).toMatch(/aviso_de_agendamento_forbidden/i);
  });

  it("the anon key does not achieve the function", () => {
    expect(errorOf(`set role anon;\n${setValue(ORG, false)}`)).toMatch(/permission denied/i);
  });
});
