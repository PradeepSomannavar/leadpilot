import { beforeAll, describe, expect, it } from "vitest";

import {
  GOV_AGENT_A,
  GOV_AGENT_B,
  GOV_MANAGER,
  GOV_ORG,
  GOV_VIEWER,
  countAs,
  seedGov,
  sql,
  writeCountAs,
} from "./gov-helpers";


const APPT = "e2902001-0000-4000-8000-000000000001";
const APPT_B = "e2902001-0000-4000-8000-000000000002";

const APPT_B_CLEAR = "e2902001-0000-4000-8000-000000000003";
const APPT_NULO = "e2902001-0000-4000-8000-000000000004";

const TASK = "e2902002-0000-4000-8000-000000000001";
const TASK_B = "e2902002-0000-4000-8000-000000000002";
const TASK_B_CLEAR = "e2902002-0000-4000-8000-000000000003";
const TASK_NULO = "e2902002-0000-4000-8000-000000000004";


const OTHER_ORG = "e2904000-0000-4000-8000-000000000001";
const APPT_OTHER_ORG = "e2904001-0000-4000-8000-000000000001";


const OFF_ORG = "e2903500-0000-4000-8000-000000000001";
const APPT_B_OFF = "e2903501-0000-4000-8000-000000000001";
const APPT_B_OFF_CLEAR = "e2903501-0000-4000-8000-000000000002";
const APPT_NULO_OFF = "e2903501-0000-4000-8000-000000000003";
const TASK_B_OFF = "e2903502-0000-4000-8000-000000000001";
const TASK_B_OFF_CLEAR = "e2903502-0000-4000-8000-000000000002";
const TASK_NULO_OFF = "e2903502-0000-4000-8000-000000000003";


const OWN_ORG = "e2903000-0000-4000-8000-000000000001";
const APPT_B_OWN = "e2903001-0000-4000-8000-000000000001";
const APPT_B_OWN_CLEAR = "e2903001-0000-4000-8000-000000000002";
const APPT_NULO_OWN = "e2903001-0000-4000-8000-000000000003";
const TASK_B_OWN = "e2903002-0000-4000-8000-000000000001";
const TASK_B_OWN_CLEAR = "e2903002-0000-4000-8000-000000000002";

const TASK_OF_AUTO_OWN = "e2903002-0000-4000-8000-000000000003";

beforeAll(() => {
  seedGov();

  sql(`
    insert into public.calendar_appointments
      (id, organization_id, title, starts_at, ends_at, owner_user_id, status)
    values
      ('${APPT}',        '${GOV_ORG}', 'Compromisso do agent A', now() + interval '2 days', now() + interval '2 days 30 minutes', '${GOV_AGENT_A}', 'confirmed'),
      ('${APPT_B}',        '${GOV_ORG}', 'Compromisso do agent B', now() + interval '3 days', now() + interval '3 days 30 minutes', '${GOV_AGENT_B}', 'confirmed'),
      ('${APPT_B_CLEAR}', '${GOV_ORG}', 'Compromisso do agent B (probe de DELETE)', now() + interval '4 days', now() + interval '4 days 30 minutes', '${GOV_AGENT_B}', 'confirmed'),
      ('${APPT_NULO}',     '${GOV_ORG}', 'Compromisso sem dono (fila)', now() + interval '5 days', now() + interval '5 days 30 minutes', null, 'confirmed')
      on conflict (id) do nothing;

    insert into public.crm_tasks (id, organization_id, title, status, assigned_to, created_by)
    values
      ('${TASK}',        '${GOV_ORG}', 'Tarefa do agent A', 'pending', '${GOV_AGENT_A}', '${GOV_AGENT_A}'),
      ('${TASK_B}',        '${GOV_ORG}', 'Tarefa do agent B', 'pending', '${GOV_AGENT_B}', '${GOV_AGENT_B}'),
      ('${TASK_B_CLEAR}', '${GOV_ORG}', 'Tarefa do agent B (probe de DELETE)', 'pending', '${GOV_AGENT_B}', '${GOV_AGENT_B}'),
      ('${TASK_NULO}',     '${GOV_ORG}', 'Tarefa sem responsável (fila)', 'pending', null, null)
      on conflict (id) do nothing;

    -- ─── As organizações de teste, isoladas de propósito: mexer nas settings do
    -- GOV_ORG mediria outro produto e sujaria os arquivos vizinhos que
    -- compartilham a fixture. Cada modo restritivo mora na sua.

    -- A OUTRA empresa (o caso de leitura entre organizações, abaixo). A opção
    -- dela fica AUSENTE de propósito: é a organização em que o
    -- o fn_colegas_podem_mexer_na_agenda devolve verdadeiro, e é exatamente aí
    -- que um or solto na policy de SELECT abriria a leitura entre empresas.
    insert into public.organizations (id, slug, legal_name, display_name)
      values ('${OTHER_ORG}', 'inv-2902-outra', 'Invariante 2902 Outra', 'Inv 2902 Outra')
      on conflict (id) do nothing;
    insert into public.user_organizations (user_id, organization_id, role, accepted_at)
      values ('${GOV_AGENT_B}', '${OTHER_ORG}', 'agent', now())
      on conflict do nothing;
    insert into public.calendar_appointments
      (id, organization_id, title, starts_at, ends_at, owner_user_id, status)
    values
      ('${APPT_OTHER_ORG}', '${OTHER_ORG}', 'Compromisso de outra empresa', now() + interval '11 days', now() + interval '11 days 30 minutes', '${GOV_AGENT_B}', 'confirmed')
      on conflict (id) do nothing;

    -- Opção da #978 em FALSO, no modo default: é aqui que a régua da #2902
    -- aperta (o outro lado da colisão declarada).
    insert into public.organizations (id, slug, legal_name, display_name, settings)
      values ('${OFF_ORG}', 'inv-2902-off', 'Invariante 2902 Off', 'Inv 2902 Off',
              jsonb_build_object('colegas_podem_mexer_na_agenda', false))
      on conflict (id) do nothing;
    insert into public.user_organizations (user_id, organization_id, role, accepted_at) values
      ('${GOV_AGENT_A}', '${OFF_ORG}', 'agent',   now()),
      ('${GOV_AGENT_B}', '${OFF_ORG}', 'agent',   now()),
      ('${GOV_MANAGER}', '${OFF_ORG}', 'manager', now()),
      ('${GOV_VIEWER}',  '${OFF_ORG}', 'viewer',  now())
      on conflict do nothing;

    insert into public.calendar_appointments
      (id, organization_id, title, starts_at, ends_at, owner_user_id, status)
    values
      ('${APPT_B_OFF}',        '${OFF_ORG}', 'Compromisso do agent B (opção desligada)', now() + interval '6 days', now() + interval '6 days 30 minutes', '${GOV_AGENT_B}', 'confirmed'),
      ('${APPT_B_OFF_CLEAR}', '${OFF_ORG}', 'Compromisso do agent B (probe de DELETE, opção desligada)', now() + interval '7 days', now() + interval '7 days 30 minutes', '${GOV_AGENT_B}', 'confirmed'),
      ('${APPT_NULO_OFF}',     '${OFF_ORG}', 'Compromisso sem dono (opção desligada)', now() + interval '8 days', now() + interval '8 days 30 minutes', null, 'confirmed')
      on conflict (id) do nothing;

    insert into public.crm_tasks (id, organization_id, title, status, assigned_to, created_by)
    values
      ('${TASK_B_OFF}',        '${OFF_ORG}', 'Tarefa do agent B (opção desligada)', 'pending', '${GOV_AGENT_B}', '${GOV_AGENT_B}'),
      ('${TASK_B_OFF_CLEAR}', '${OFF_ORG}', 'Tarefa do agent B (probe de DELETE, opção desligada)', 'pending', '${GOV_AGENT_B}', '${GOV_AGENT_B}'),
      ('${TASK_NULO_OFF}',     '${OFF_ORG}', 'Tarefa sem responsável (opção desligada)', 'pending', null, null)
      on conflict (id) do nothing;

    -- Modo "Só os seus" COM a opção desligada: o recorte mais estreito que
    -- existe — nem a fila entra.
    insert into public.organizations (id, slug, legal_name, display_name, settings)
      values ('${OWN_ORG}', 'inv-2902-own', 'Invariante 2902 Own', 'Inv 2902 Own',
              jsonb_build_object('visibility_mode', 'own', 'colegas_podem_mexer_na_agenda', false))
      on conflict (id) do nothing;
    insert into public.user_organizations (user_id, organization_id, role, accepted_at) values
      ('${GOV_AGENT_A}', '${OWN_ORG}', 'agent',   now()),
      ('${GOV_AGENT_B}', '${OWN_ORG}', 'agent',   now()),
      ('${GOV_MANAGER}', '${OWN_ORG}', 'manager', now())
      on conflict do nothing;

    insert into public.calendar_appointments
      (id, organization_id, title, starts_at, ends_at, owner_user_id, status)
    values
      ('${APPT_B_OWN}',        '${OWN_ORG}', 'Compromisso do agent B (modo own)', now() + interval '9 days', now() + interval '9 days 30 minutes', '${GOV_AGENT_B}', 'confirmed'),
      ('${APPT_B_OWN_CLEAR}', '${OWN_ORG}', 'Compromisso do agent B (probe de DELETE, modo own)', now() + interval '10 days', now() + interval '10 days 30 minutes', '${GOV_AGENT_B}', 'confirmed'),
      ('${APPT_NULO_OWN}',     '${OWN_ORG}', 'Compromisso sem dono (modo own)', now() + interval '11 days', now() + interval '11 days 30 minutes', null, 'confirmed')
      on conflict (id) do nothing;

    insert into public.crm_tasks (id, organization_id, title, status, assigned_to, created_by)
    values
      ('${TASK_B_OWN}',        '${OWN_ORG}', 'Tarefa do agent B (modo own)', 'pending', '${GOV_AGENT_B}', '${GOV_AGENT_B}'),
      ('${TASK_B_OWN_CLEAR}', '${OWN_ORG}', 'Tarefa do agent B (probe de DELETE, modo own)', 'pending', '${GOV_AGENT_B}', '${GOV_AGENT_B}'),
      ('${TASK_OF_AUTO_OWN}',  '${OWN_ORG}', 'Tarefa sem responsável do agent A', 'pending', null, '${GOV_AGENT_A}')
      on conflict (id) do nothing;
  `);
});

describe("calendar — #978's option on by absence (the default): colleagues see and change the team's calendar", () => {
  it("agent A SEES agent B's appointment — the option turned on delivers the team's agenda", () => {
    expect(
      countAs(GOV_AGENT_A, `select count(*) from public.calendar_appointments where id = '${APPT_B}';`),
    ).toBe(1);
  });

  it("agent A sees its own commitment (positive control)", () => {
    expect(
      countAs(GOV_AGENT_A, `select count(*) from public.calendar_appointments where id = '${APPT}';`),
    ).toBe(1);
  });

  it("agent A sees the appointment WITHOUT an owner by default (it is the same queue as the conversations)", () => {
    expect(
      countAs(GOV_AGENT_A, `select count(*) from public.calendar_appointments where id = '${APPT_NULO}';`),
    ).toBe(1);
  });

  it("agent A DOES NOT see the commitment of ANOTHER organization (`or` does not cross company)", () => {
    expect(
      countAs(
        GOV_AGENT_A,
        `select count(*) from public.calendar_appointments where id = '${APPT_OTHER_ORG}';`,
      ),
    ).toBe(0);
  });

  it("manager sees the commitments of the two attendants (org-wide, preserved)", () => {
    expect(
      countAs(
        GOV_MANAGER,
        `select count(*) from public.calendar_appointments where id in ('${APPT}', '${APPT_B}');`,
      ),
    ).toBe(2);
  });

  it("viewer READS the team's agenda — the gate is for writing, not access", () => {
    expect(
      countAs(
        GOV_VIEWER,
        `select count(*) from public.calendar_appointments where id in ('${APPT}', '${APPT_B}');`,
      ),
    ).toBe(2);
  });

  it("agent A EDITA his own commitment (his work doesn't break)", () => {
    expect(
      writeCountAs(
        GOV_AGENT_A,
        `update public.calendar_appointments set title = 'Compromisso do agent A (editado)' where id = '${APPT}'`,
      ),
    ).toBe(1);
  });

  it("agent A EDITS agent B's commitment — this is what #978 decided and the RPC already allowed", () => {
    expect(
      writeCountAs(
        GOV_AGENT_A,
        `update public.calendar_appointments set title = 'remarcado pelo agent A' where id = '${APPT_B}'`,
      ),
    ).toBe(1);
  });

  it("agent A DELETES agent B's appointment (the option is about the entire agenda, not just about editing)", () => {
    expect(
      writeCountAs(GOV_AGENT_A, `delete from public.calendar_appointments where id = '${APPT_B_CLEAR}'`),
    ).toBe(1);
  });

  it("agent A edits the appointment WITHOUT owner in default (pulls the queue)", () => {
    expect(
      writeCountAs(
        GOV_AGENT_A,
        `update public.calendar_appointments set title = 'Compromisso da fila (assumido)' where id = '${APPT_NULO}'`,
      ),
    ).toBe(1);
  });

  it("agent CREATES own commitment", () => {
    expect(
      writeCountAs(
        GOV_AGENT_A,
        `insert into public.calendar_appointments (organization_id, title, starts_at, ends_at, owner_user_id)
           values ('${GOV_ORG}', 'Compromisso novo do agent A', now() + interval '12 days', now() + interval '12 days 30 minutes', '${GOV_AGENT_A}')`,
      ),
    ).toBe(1);
  });

  it("agent A CREATES appointment on behalf of a colleague — what the route has always promised with the option turned on", () => {
    expect(
      writeCountAs(
        GOV_AGENT_A,
        `insert into public.calendar_appointments (organization_id, title, starts_at, ends_at, owner_user_id)
           values ('${GOV_ORG}', 'Compromisso do agent A na agenda do B', now() + interval '13 days', now() + interval '13 days 30 minutes', '${GOV_AGENT_B}')`,
      ),
    ).toBe(1);
  });

  it("manager EDIT an attendant's appointment (org-wide write, preserved)", () => {
    expect(
      writeCountAs(
        GOV_MANAGER,
        `update public.calendar_appointments set title = 'Compromisso do agent B (remarcado pelo manager)' where id = '${APPT_B}'`,
      ),
    ).toBe(1);
  });
});

describe("tasks — #978's option on by absence (the default): colleagues see and edit team tasks", () => {
  it("agent A SEES agent B's task", () => {
    expect(countAs(GOV_AGENT_A, `select count(*) from public.crm_tasks where id = '${TASK_B}';`)).toBe(1);
  });

  it("agent A sees the task itself (positive control)", () => {
    expect(countAs(GOV_AGENT_A, `select count(*) from public.crm_tasks where id = '${TASK}';`)).toBe(1);
  });

  it("agent A sees the task WITHOUT responsible in the default (it is the team queue)", () => {
    expect(countAs(GOV_AGENT_A, `select count(*) from public.crm_tasks where id = '${TASK_NULO}';`)).toBe(1);
  });

  it("manager sees the tasks of the two attendants (org-wide, preserved)", () => {
    expect(
      countAs(GOV_MANAGER, `select count(*) from public.crm_tasks where id in ('${TASK}', '${TASK_B}');`),
    ).toBe(2);
  });

  it("viewer READS the team's tasks — that's what the house declared to 0210", () => {
    expect(
      countAs(GOV_VIEWER, `select count(*) from public.crm_tasks where id in ('${TASK}', '${TASK_B}');`),
    ).toBe(2);
  });

  it("agent EDITS the task itself", () => {
    expect(
      writeCountAs(GOV_AGENT_A, `update public.crm_tasks set status = 'in_progress' where id = '${TASK}'`),
    ).toBe(1);
  });

  it("agent A EDIT agent B's task (the option on covers both screens)", () => {
    expect(
      writeCountAs(GOV_AGENT_A, `update public.crm_tasks set title = 'revisada pelo agent A' where id = '${TASK_B}'`),
    ).toBe(1);
  });

  it("agent A DELETES agent B's task", () => {
    expect(writeCountAs(GOV_AGENT_A, `delete from public.crm_tasks where id = '${TASK_B_CLEAR}'`)).toBe(1);
  });

  it("agent A edits the task WITHOUT the default responsible (pulls the queue)", () => {
    expect(
      writeCountAs(GOV_AGENT_A, `update public.crm_tasks set assigned_to = '${GOV_AGENT_A}' where id = '${TASK_NULO}'`),
    ).toBe(1);
  });

  it("agent A CREATES its own task", () => {
    expect(
      writeCountAs(
        GOV_AGENT_A,
        `insert into public.crm_tasks (organization_id, title, assigned_to, created_by)
           values ('${GOV_ORG}', 'Tarefa nova do agent A', '${GOV_AGENT_A}', '${GOV_AGENT_A}')`,
      ),
    ).toBe(1);
  });

  it("agent DELIVERS a task to a colleague (the screen offers the team in charge)", () => {
    expect(
      writeCountAs(
        GOV_AGENT_A,
        `insert into public.crm_tasks (organization_id, title, assigned_to, created_by)
           values ('${GOV_ORG}', 'Tarefa que o agent A entrega ao agent B', '${GOV_AGENT_B}', '${GOV_AGENT_A}')`,
      ),
    ).toBe(1);
  });

  it("manager EDIT an attendant's task (org-wide write, preserved)", () => {
    expect(
      writeCountAs(GOV_MANAGER, `update public.crm_tasks set title = 'Tarefa do agent B (revisada)' where id = '${TASK_B}'`),
    ).toBe(1);
  });
});

describe("agenda and tasks — #978 option OFF (default `own_and_unassigned`): #2902 ruler tightens", () => {
  it("⭐ agent A DOES NOT see agent B's commitment (the defect in #2902, closed with the false option)", () => {
    expect(
      countAs(GOV_AGENT_A, `select count(*) from public.calendar_appointments where id = '${APPT_B_OFF}';`),
    ).toBe(0);
  });

  it("⭐ agent A DOES NOT edit agent B's appointment (0 lines)", () => {
    expect(
      writeCountAs(
        GOV_AGENT_A,
        `update public.calendar_appointments set title = 'invadido pelo agent A' where id = '${APPT_B_OFF}'`,
      ),
    ).toBe(0);
  });

  it("⭐ agent A DOES NOT delete agent B's appointment (0 lines)", () => {
    expect(
      writeCountAs(GOV_AGENT_A, `delete from public.calendar_appointments where id = '${APPT_B_OFF_CLEAR}'`),
    ).toBe(0);
  });

  it("agent A DOES NOT create appointment on behalf of a colleague (`with check` refuses)", () => {
    expect(
      writeCountAs(
        GOV_AGENT_A,
        `insert into public.calendar_appointments (organization_id, title, starts_at, ends_at, owner_user_id)
           values ('${OFF_ORG}', 'Compromisso do agent A na agenda do B', now() + interval '14 days', now() + interval '14 days 30 minutes', '${GOV_AGENT_B}')`,
      ),
    ).toBe(0);
  });

  it("agent A sees its own commitment (positive control of restrictive mode)", () => {
    expect(
      writeCountAs(
        GOV_AGENT_A,
        `insert into public.calendar_appointments (organization_id, title, starts_at, ends_at, owner_user_id)
           values ('${OFF_ORG}', 'Compromisso novo do agent A (opção desligada)', now() + interval '15 days', now() + interval '15 days 30 minutes', '${GOV_AGENT_A}')`,
      ),
    ).toBe(1);
  });

  it("agent A sees and edits the appointment WITHOUT owner (`own_and_unassigned` queue survives)", () => {
    expect(
      countAs(GOV_AGENT_A, `select count(*) from public.calendar_appointments where id = '${APPT_NULO_OFF}';`),
    ).toBe(1);
    expect(
      writeCountAs(
        GOV_AGENT_A,
        `update public.calendar_appointments set title = 'Compromisso da fila (assumido, opção desligada)' where id = '${APPT_NULO_OFF}'`,
      ),
    ).toBe(1);
  });

  it("⭐ agent A DOES NOT see agent B's task", () => {
    expect(countAs(GOV_AGENT_A, `select count(*) from public.crm_tasks where id = '${TASK_B_OFF}';`)).toBe(0);
  });

  it("⭐ agent A DOES NOT edit agent B's task (0 lines)", () => {
    expect(
      writeCountAs(GOV_AGENT_A, `update public.crm_tasks set title = 'invadida pelo agent A' where id = '${TASK_B_OFF}'`),
    ).toBe(0);
  });

  it("⭐ agent A DOES NOT delete agent B's task (0 lines)", () => {
    expect(writeCountAs(GOV_AGENT_A, `delete from public.crm_tasks where id = '${TASK_B_OFF_CLEAR}'`)).toBe(0);
  });

  it("agent A sees and assumes the task WITHOUT the person responsible (the team queue, preserved)", () => {
    expect(countAs(GOV_AGENT_A, `select count(*) from public.crm_tasks where id = '${TASK_NULO_OFF}';`)).toBe(1);
    expect(
      writeCountAs(GOV_AGENT_A, `update public.crm_tasks set assigned_to = '${GOV_AGENT_A}' where id = '${TASK_NULO_OFF}'`),
    ).toBe(1);
  });

  it("agent DELIVERS a task to a colleague even with the option turned off (delivering is not editing the other's task)", () => {
    expect(
      writeCountAs(
        GOV_AGENT_A,
        `insert into public.crm_tasks (organization_id, title, assigned_to, created_by)
           values ('${OFF_ORG}', 'Tarefa que o agent A entrega ao agent B (opção desligada)', '${GOV_AGENT_B}', '${GOV_AGENT_A}')`,
      ),
    ).toBe(1);
  });

  it("manager sees and edits the attendant's appointment and task (the ladder stops at manager+)", () => {
    expect(
      countAs(GOV_MANAGER, `select count(*) from public.calendar_appointments where id = '${APPT_B_OFF}';`),
    ).toBe(1);
    expect(
      writeCountAs(
        GOV_MANAGER,
        `update public.calendar_appointments set title = 'remarcado pelo manager (opção desligada)' where id = '${APPT_B_OFF}'`,
      ),
    ).toBe(1);
    expect(countAs(GOV_MANAGER, `select count(*) from public.crm_tasks where id = '${TASK_B_OFF}';`)).toBe(1);
  });

  it("viewer READS the team's agenda and tasks even with the option turned off (the gate is for writing)", () => {
    expect(
      countAs(GOV_VIEWER, `select count(*) from public.calendar_appointments where id = '${APPT_B_OFF}';`),
    ).toBe(1);
    expect(countAs(GOV_VIEWER, `select count(*) from public.crm_tasks where id = '${TASK_B_OFF}';`)).toBe(1);
  });
});

describe("agenda and tasks — organization in visibility_mode = 'own' and option turned off (only yours)", () => {
  it("⭐ agent A DOES NOT see the commitment of agent B (or from the same team)", () => {
    expect(
      countAs(GOV_AGENT_A, `select count(*) from public.calendar_appointments where id = '${APPT_B_OWN}';`),
    ).toBe(0);
  });

  it("⭐ agent A DOES NOT see the appointment WITHOUT owner (in 'own' the queue does not count)", () => {
    expect(
      countAs(GOV_AGENT_A, `select count(*) from public.calendar_appointments where id = '${APPT_NULO_OWN}';`),
    ).toBe(0);
  });

  it("⭐ agent A DOES NOT edit agent B's appointment (0 lines)", () => {
    expect(
      writeCountAs(
        GOV_AGENT_A,
        `update public.calendar_appointments set title = 'invadido' where id = '${APPT_B_OWN}'`,
      ),
    ).toBe(0);
  });

  it("⭐ agent A DOES NOT delete agent B's appointment (0 lines)", () => {
    expect(
      writeCountAs(GOV_AGENT_A, `delete from public.calendar_appointments where id = '${APPT_B_OWN_CLEAR}'`),
    ).toBe(0);
  });

  it("org manager in 'own' sees the attendant's commitment (the ladder stops at manager+)", () => {
    expect(
      countAs(GOV_MANAGER, `select count(*) from public.calendar_appointments where id = '${APPT_B_OWN}';`),
    ).toBe(1);
  });

  it("⭐ agent A DOES NOT see agent B's task", () => {
    expect(countAs(GOV_AGENT_A, `select count(*) from public.crm_tasks where id = '${TASK_B_OWN}';`)).toBe(0);
  });

  it("⭐ agent A DOES NOT edit agent B's task (0 lines)", () => {
    expect(
      writeCountAs(
        GOV_AGENT_A,
        `update public.crm_tasks set title = 'invadida' where id = '${TASK_B_OWN}'`,
      ),
    ).toBe(0);
  });

  it("⭐ agent A DOES NOT delete agent B's task (0 lines)", () => {
    expect(writeCountAs(GOV_AGENT_A, `delete from public.crm_tasks where id = '${TASK_B_OWN_CLEAR}'`)).toBe(0);
  });

  it("agent A sees OWN task without responsibility — the creator is what keeps it alive in 'own'", () => {
    expect(
      countAs(GOV_AGENT_A, `select count(*) from public.crm_tasks where id = '${TASK_OF_AUTO_OWN}';`),
    ).toBe(1);
  });

  it("agent CREATES task without responsible in 'own' (the form does not turn into 500)", () => {
    expect(
      writeCountAs(
        GOV_AGENT_A,
        `insert into public.crm_tasks (organization_id, title, assigned_to, created_by)
           values ('${OWN_ORG}', 'Tarefa sem responsável em own', null, '${GOV_AGENT_A}')`,
      ),
    ).toBe(1);
  });

  it("org manager in 'own' sees the attendant's task", () => {
    expect(countAs(GOV_MANAGER, `select count(*) from public.crm_tasks where id = '${TASK_B_OWN}';`)).toBe(1);
  });
});
