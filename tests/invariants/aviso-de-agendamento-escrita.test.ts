import { beforeAll, describe, expect, it } from "vitest";

import { motivoDoErro, sql } from "./psql-transporte";

const ORG = "07070000-0000-4000-8000-000000000001";
const ORG_B = "07070000-0000-4000-8000-000000000002";

const ORG_C = "07070000-0000-4000-8000-000000000003";
const ADMIN = "07070000-1111-4000-8000-000000000001";
const MANAGER = "07070000-1111-4000-8000-000000000002";
const ATTENDANT = "07070000-1111-4000-8000-000000000003";
const READER = "07070000-1111-4000-8000-000000000004";
const ADMIN_B = "07070000-1111-4000-8000-000000000005";
const ADMIN_C = "07070000-1111-4000-8000-000000000006";
const SESSIONA = "07070000-2222-4000-8000-000000000001";
const SESSIONB = "07070000-2222-4000-8000-000000000002";
const SESSIONDESCARTAVEL = "07070000-2222-4000-8000-000000000003";
const CONTACT = "07070000-3333-4000-8000-000000000001";

function member(userId: string): string {
  return `set role authenticated;
    select set_config('request.jwt.claims', '{"sub":"${userId}"}', false);`;
}

function accountMember(userId: string, query: string): number {
  const output = sql(`${member(userId)}\n${query};`).trim();
  const last = output.split("\n").at(-1) ?? "";
  if (!/^\d+$/.test(last)) throw new Error(`saída inesperada do psql: ${output}`);
  return Number(last);
}

function value(query: string): string {
  return (sql(query).trim().split("\n").at(-1) ?? "").trim();
}


function boolean(query: string): boolean {
  const raw = value(query);
  if (raw === "t" || raw === "true") return true;
  if (raw === "f" || raw === "false") return false;
  throw new Error(`INSTRUMENTO: o psql não devolveu um booleano: ${JSON.stringify(raw)}`);
}

function errorOf(command: string): string {
  try {
    sql(command);
    return "";
  } catch (e) {
    return motivoDoErro(e);
  }
}

const setValue = (org: string, uses: boolean, channel: string | null, tel: string | null, confirms = false) =>
  `select public.fn_definir_aviso_de_agendamento('${org}', ${uses}, ${channel ? `'${channel}'` : "null"}, ${
    tel ? `'${tel}'` : "null"
  }, true, ${confirms});`;

const CONFIGS = "select count(*) from public.config_aviso_de_agendamento";
const DELIVERIES = "select count(*) from public.entregas_de_aviso_de_agendamento";

beforeAll(() => {
  sql(`
    insert into auth.users (id, email) values
      ('${ADMIN}',     'aviso-0707-admin-a@invariant.test'),
      ('${MANAGER}',    'aviso-0707-gestor-a@invariant.test'),
      ('${ATTENDANT}', 'aviso-0707-agent-a@invariant.test'),
      ('${READER}',    'aviso-0707-viewer-a@invariant.test'),
      ('${ADMIN_B}',     'aviso-0707-admin-b@invariant.test'),
      ('${ADMIN_C}',     'aviso-0707-admin-c@invariant.test')
      on conflict do nothing;

    insert into public.organizations (id, slug, legal_name, display_name) values
      ('${ORG}', 'aviso-0707-a', 'Aviso 0707 A', 'Aviso 0707 A'),
      ('${ORG_B}', 'aviso-0707-b', 'Aviso 0707 B', 'Aviso 0707 B'),
      ('${ORG_C}', 'aviso-0707-c', 'Aviso 0707 C', 'Aviso 0707 C')
      on conflict do nothing;

    insert into public.user_organizations (user_id, organization_id, role, accepted_at) values
      ('${ADMIN}',     '${ORG}', 'admin',   now()),
      ('${MANAGER}',    '${ORG}', 'manager', now()),
      ('${ATTENDANT}', '${ORG}', 'agent',   now()),
      ('${READER}',    '${ORG}', 'viewer',  now()),
      ('${ADMIN_B}',     '${ORG_B}', 'admin',   now()),
      ('${ADMIN_C}',     '${ORG_C}', 'admin',   now())
      on conflict do nothing;

    do $seed$ begin
      insert into public.channel_sessions (id, organization_id, waha_session_name, webhook_secret_encrypted)
        values ('${SESSIONA}', '${ORG}', 'aviso-0707-a', '\\x00'::bytea);
    exception when unique_violation then null; end $seed$;
    do $seed$ begin
      insert into public.channel_sessions (id, organization_id, waha_session_name, webhook_secret_encrypted)
        values ('${SESSIONB}', '${ORG_B}', 'aviso-0707-b', '\\x00'::bytea);
    exception when unique_violation then null; end $seed$;

    insert into public.contacts (id, organization_id, display_name)
      values ('${CONTACT}', '${ORG}', 'Aviso 0707 Contato') on conflict do nothing;

    -- O aviso de caso de A e de B existe: é a referência do padrão.
    insert into public.config_aviso_de_caso (organization_id, channel_session_id, telefone_destino, ligado)
      values ('${ORG}', '${SESSIONA}', '+5531998966398', true),
             ('${ORG_B}', '${SESSIONB}', '+5511988887777', true)
      on conflict (organization_id) do nothing;

    -- Uma configuração e uma entrega em CADA organização: sem a do vizinho,
    -- "o vizinho lê zero" seria satisfeito por tabela vazia.
    insert into public.config_aviso_de_agendamento (organization_id, usa_numero_do_aviso_de_caso, ligado)
      values ('${ORG}', true, true), ('${ORG_B}', true, true)
      on conflict (organization_id) do nothing;
    insert into public.entregas_de_aviso_de_agendamento (organization_id, tipo, dia, destino, status)
      values ('${ORG}', 'resumo', '2026-10-21', '+5531998966398', 'enviado'),
             ('${ORG_B}', 'resumo', '2026-10-21', '+5511988887777', 'enviado')
      on conflict do nothing;
  `);
});

describe("0707 — the configuration is read by the administrator", () => {
  it("POSITIVE CONTROL: the admin reads the configuration itself", () => {
    expect(accountMember(ADMIN, CONFIGS)).toBe(1);
  });

  it("the neighbor's admin reads his and never A's", () => {
    expect(accountMember(ADMIN_B, CONFIGS)).toBe(1);
    expect(accountMember(ADMIN_B, `${CONFIGS} where organization_id = '${ORG}'`)).toBe(0);
  });

  it("`agent` and `viewer` from the same organization do not read the configuration", () => {
    expect(accountMember(ATTENDANT, CONFIGS)).toBe(0);
    expect(accountMember(READER, CONFIGS)).toBe(0);
  });
});

describe("0707 — the history is read by the operator", () => {
  it("POSITIVE CONTROL: the manager reads the history of the organization itself", () => {
    expect(accountMember(MANAGER, DELIVERIES)).toBe(1);
  });

  it("the neighbor does not read A's history; `viewer` does not read anything", () => {
    expect(accountMember(ADMIN_B, `${DELIVERIES} where organization_id = '${ORG}'`)).toBe(0);
    expect(accountMember(READER, DELIVERIES)).toBe(0);
  });
});

describe("0707 — `authenticated` does not write to either", () => {
  const writes: Array<[string, string]> = [
    [
      "insert na configuração",
      `insert into public.config_aviso_de_agendamento (organization_id, usa_numero_do_aviso_de_caso) values ('${ORG_C}', true)`,
    ],
    ["update na configuração", `update public.config_aviso_de_agendamento set ligado = false where organization_id = '${ORG}'`],
    ["delete na configuração", `delete from public.config_aviso_de_agendamento where organization_id = '${ORG}'`],
    [
      "insert na entrega",
      `insert into public.entregas_de_aviso_de_agendamento (organization_id, tipo, dia, destino) values ('${ORG}', 'resumo', '2026-10-22', '+5531900000000')`,
    ],
    ["update na entrega", `update public.entregas_de_aviso_de_agendamento set status = 'falhou' where organization_id = '${ORG}'`],
    ["delete na entrega", `delete from public.entregas_de_aviso_de_agendamento where organization_id = '${ORG}'`],
  ];
  for (const [name, command] of writes) {
    it(`${name} is refused even for admin`, () => {
      const error = errorOf(`${member(ADMIN)}\n${command};`);
      expect(error, `${name} passou — a tabela ganhou uma porta de escrita`).not.toBe("");
      expect(error).toMatch(/permission denied|row-level security|violates/i);
    });
  }
});

describe("0707 — fn_definir_aviso_de_scheduling is the only port", () => {
  it("`agent` and `viewer` are refused", () => {
    expect(errorOf(`${member(ATTENDANT)}\n${setValue(ORG, true, null, null)}`)).toMatch(
      /aviso_de_agendamento_forbidden|permission denied/i,
    );
    expect(errorOf(`${member(READER)}\n${setValue(ORG, true, null, null)}`)).toMatch(
      /aviso_de_agendamento_forbidden|permission denied/i,
    );
  });

  it("POSITIVE CONTROL: admin uses case notice number", () => {
    expect(sql(`${member(ADMIN)}\n${setValue(ORG, true, null, null)}`)).toContain("trocou_numero");
  });

  it("admin from ANOTHER organization is declined", () => {
    expect(errorOf(`${member(ADMIN_B)}\n${setValue(ORG, true, null, null)}`)).toMatch(/aviso_de_agendamento_forbidden/i);
  });

  it("without case notice, \"use case notice number\" is refused", () => {
    expect(errorOf(`${member(ADMIN_C)}\n${setValue(ORG_C, true, null, null)}`)).toMatch(
      /aviso_de_agendamento_sem_aviso_de_caso/i,
    );
  });

  it("own number with the NEIGHBOR connection is refused", () => {
    expect(errorOf(`${member(ADMIN)}\n${setValue(ORG, false, SESSIONB, "+5531977774444")}`)).toMatch(
      /aviso_de_agendamento_canal_invalido/i,
    );
  });

  it("number of a connection from OWN organization is refused", () => {
    sql(`update public.channel_sessions set phone_number = '+5531955554444' where id = '${SESSIONA}';`);
    const error = errorOf(`${member(ADMIN)}\n${setValue(ORG, false, SESSIONA, "+5531955554444")}`);
    sql(`update public.channel_sessions set phone_number = null where id = '${SESSIONA}';`);
    expect(error).toMatch(/aviso_de_agendamento_numero_da_propria_org/i);
  });

  it("number that IS ALREADY A CUSTOMER requires confirmation, in both spellings of the ninth digit", () => {
    sql(`update public.contacts set phone_number = '+553193333222' where id = '${CONTACT}';`);
    const error = errorOf(`${member(ADMIN)}\n${setValue(ORG, false, SESSIONA, "+5531993333222")}`);
    const withConfirmation = sql(`${member(ADMIN)}\n${setValue(ORG, false, SESSIONA, "+5531993333222", true)}`);
    sql(`update public.contacts set phone_number = null where id = '${CONTACT}';`);
    expect(error).toMatch(/aviso_de_agendamento_numero_de_cliente/i);
    expect(withConfirmation).toContain("trocou_numero");
    expect(
      value(`select telefone_destino from public.config_aviso_de_agendamento where organization_id = '${ORG}'`),
    ).toBe("+5531993333222");
  });

  it("anon does not have EXECUTE in both functions; purge is also closed to authenticated", () => {
    expect(
      boolean(
        `select has_function_privilege('anon', 'public.fn_definir_aviso_de_agendamento(uuid,boolean,uuid,text,boolean,boolean,text)', 'EXECUTE')::text`,
      ),
    ).toBe(false);
    for (const role of ["anon", "authenticated"]) {
      expect(
        boolean(
          `select has_function_privilege('${role}', 'public.fn_expurgar_avisos_de_agendamento_vencidos(int,int)', 'EXECUTE')::text`,
        ),
      ).toBe(false);
    }
  });
});

describe("9060 — the group is an extra destination, with its own delivery", () => {
  const GROUP = "120363000000000001@g.us";
  const EVENT = "07670000-4444-4000-8000-000000000001";
  const setWithGroup = (group: string | null) =>
    `select public.fn_definir_aviso_de_agendamento('${ORG}', true, null, null, true, false, ${
      group === null ? "null" : `'${group}'`
    });`;
  const deliveryOfEvent = (target: string) =>
    `insert into public.entregas_de_aviso_de_agendamento (organization_id, tipo, event_id, evento, alvo, destino, status)
       values ('${ORG}', 'aviso', '${EVENT}', 'appointment.created', '${target}', '${target === "grupo" ? GROUP : "+5531998966398"}', 'pendente');`;
  const summaryOfDay = (target: string) =>
    `insert into public.entregas_de_aviso_de_agendamento (organization_id, tipo, dia, alvo, destino, status)
       values ('${ORG}', 'resumo', '2026-10-25', '${target}', '${target === "grupo" ? GROUP : "+5531998966398"}', 'pendente');`;

  it("POSITIVE CONTROL: the admin saves a group, and `null` takes it away", () => {
    sql(`${member(ADMIN)}\n${setWithGroup(GROUP)}`);
    expect(value(`select grupo_destino from public.config_aviso_de_agendamento where organization_id = '${ORG}'`)).toBe(GROUP);
    sql(`${member(ADMIN)}\n${setWithGroup(null)}`);
    expect(value(`select coalesce(grupo_destino, 'nenhum') from public.config_aviso_de_agendamento where organization_id = '${ORG}'`)).toBe(
      "nenhum",
    );
  });

  it("group that is not a group chatId is rejected by RPC and CHECK", () => {
    expect(errorOf(`${member(ADMIN)}\n${setWithGroup("+5531998966398")}`)).toMatch(/aviso_de_agendamento_grupo_invalido/i);
    expect(
      errorOf(`update public.config_aviso_de_agendamento set grupo_destino = '5531998966398@c.us' where organization_id = '${ORG}';`),
    ).toMatch(/config_aviso_de_agendamento_grupo_check/i);
  });

  it("the old six-argument signature no longer exists", () => {
    expect(
      value(
        `select count(*) from pg_proc p join pg_namespace n on n.oid = p.pronamespace
          where n.nspname = 'public' and p.proname = 'fn_definir_aviso_de_agendamento'`,
      ),
    ).toBe("1");
  });

  it("the same event has one delivery for the number and one for the group, and no second", () => {
    expect(errorOf(deliveryOfEvent("numero"))).toBe("");
    expect(errorOf(deliveryOfEvent("grupo"))).toBe("");
    expect(errorOf(deliveryOfEvent("numero"))).toMatch(/duplicate key|unique/i);
    expect(errorOf(deliveryOfEvent("grupo"))).toMatch(/duplicate key|unique/i);
    expect(errorOf(deliveryOfEvent("todos"))).toMatch(/entregas_de_aviso_de_agendamento_alvo_check/i);
  });

  it("the summary of the day is published once for the number and once for the group", () => {
    expect(errorOf(summaryOfDay("numero"))).toBe("");
    expect(errorOf(summaryOfDay("grupo"))).toBe("");
    expect(errorOf(summaryOfDay("grupo"))).toMatch(/duplicate key|unique/i);
  });

  it("the group history follows the same RLS: the neighbor does not read", () => {
    expect(accountMember(ADMIN_B, `${DELIVERIES} where organization_id = '${ORG}' and alvo = 'grupo'`)).toBe(0);
    expect(accountMember(MANAGER, `${DELIVERIES} where alvo = 'grupo'`)).toBe(2);
  });
});

describe("0707 — deleting the pointed connection cannot fail", () => {
  it("DELETE passes, and the warning with its own number is turned off by itself", () => {
    sql(`
      do $seed$ begin
        insert into public.channel_sessions (id, organization_id, waha_session_name, webhook_secret_encrypted)
          values ('${SESSIONDESCARTAVEL}', '${ORG}', 'aviso-0707-descartavel', '\\x00'::bytea);
      exception when unique_violation then null; end $seed$;
      update public.config_aviso_de_agendamento
         set usa_numero_do_aviso_de_caso = false, channel_session_id = '${SESSIONDESCARTAVEL}',
             telefone_destino = '+5531911112222', ligado = true
       where organization_id = '${ORG}';
    `);
    expect(boolean(`select ligado::text from public.config_aviso_de_agendamento where organization_id = '${ORG}'`)).toBe(true);
    expect(errorOf(`delete from public.channel_sessions where id = '${SESSIONDESCARTAVEL}';`)).toBe("");
    expect(
      boolean(`select ligado::text from public.config_aviso_de_agendamento where organization_id = '${ORG}'`),
      "o aviso ficou LIGADO sem conexão — a tela diria ativo sobre um aviso que nunca dispara",
    ).toBe(false);
  });
});

describe("0707 — the purge respects the 30-day minimum", () => {
  it("erase the expired one and preserve the recent one, even asking for 1 day", () => {
    sql(`
      insert into public.entregas_de_aviso_de_agendamento (organization_id, tipo, dia, destino, status, created_at)
        values ('${ORG_B}', 'resumo', '2025-01-01', '+5511988887777', 'enviado', now() - interval '400 days'),
               ('${ORG_B}', 'resumo', '2026-10-01', '+5511988887777', 'enviado', now() - interval '20 days')
        on conflict do nothing;
    `);
    sql(`select public.fn_expurgar_avisos_de_agendamento_vencidos(1, 1000);`);
    expect(value(`select count(*) from public.entregas_de_aviso_de_agendamento where organization_id = '${ORG_B}' and dia = '2025-01-01'`)).toBe("0");
    expect(value(`select count(*) from public.entregas_de_aviso_de_agendamento where organization_id = '${ORG_B}' and dia = '2026-10-01'`)).toBe("1");
  });
});
