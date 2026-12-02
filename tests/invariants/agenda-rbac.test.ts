import { execFileSync } from "node:child_process";

import { beforeAll, describe, expect, it } from "vitest";

const container = process.env.TEST_DB_CONTAINER;
if (!container) {
  throw new Error(
    "TEST_DB_CONTAINER not set — rode esta suíte via `pnpm test:db` (scripts/test-db.sh)",
  );
}
const containerName: string = container;

function sql(script: string): string {
  return execFileSync(
    "docker",
    ["exec", "-i", containerName, "psql", "-U", "postgres", "-d", "postgres", "-v", "ON_ERROR_STOP=1", "-tA", "-f", "-"],
    { input: script, encoding: "utf8" },
  ).trim();
}


function writes(userId: string, command: string): boolean {
  try {
    sql(`
      set role authenticated;
      select set_config('request.jwt.claims', '{"sub":"${userId}"}', false);
      ${command}
    `);
    return true;
  } catch {
    return false;
  }
}

const ORG = "cab0c0da-0000-4000-8000-00000000000a";
const VIEWER = "cab0c0da-1111-4000-8000-000000000001";
const AGENT = "cab0c0da-1111-4000-8000-000000000002";
const OTHERAGENT = "cab0c0da-1111-4000-8000-000000000003";
const MANAGER = "cab0c0da-1111-4000-8000-000000000004";
const ADMIN = "cab0c0da-1111-4000-8000-000000000005";
const CONNECTION = "cab0c0da-2222-4000-8000-000000000001";

beforeAll(() => {
  sql(`
    insert into auth.users (id, email) values
      ('${VIEWER}',      'agenda-rbac-viewer@invariant.test'),
      ('${AGENT}',       'agenda-rbac-agent@invariant.test'),
      ('${OTHERAGENT}', 'agenda-rbac-agent2@invariant.test'),
      ('${MANAGER}',     'agenda-rbac-manager@invariant.test'),
      ('${ADMIN}',       'agenda-rbac-admin@invariant.test')
      on conflict (id) do nothing;

    insert into public.organizations (id, slug, legal_name, display_name)
      values ('${ORG}', 'agenda-rbac', 'Agenda RBAC', 'Agenda RBAC')
      on conflict (id) do nothing;

    insert into public.user_organizations (user_id, organization_id, role, accepted_at) values
      ('${VIEWER}',      '${ORG}', 'viewer',  now()),
      ('${AGENT}',       '${ORG}', 'agent',   now()),
      ('${OTHERAGENT}', '${ORG}', 'agent',   now()),
      ('${MANAGER}',     '${ORG}', 'manager', now()),
      ('${ADMIN}',       '${ORG}', 'admin',   now())
      on conflict do nothing;

    insert into public.calendar_connections (id, organization_id, user_id, account_email, status)
      values ('${CONNECTION}', '${ORG}', '${AGENT}', 'conexao@invariant.test', 'healthy')
      on conflict (id) do nothing;
  `);
});

function newType(who: string, slug: string): boolean {
  return writes(
    who,
    `insert into public.calendar_event_types (organization_id, name, slug, category, duration_minutes)
       values ('${ORG}', 'Tipo ${slug}', '${slug}', 'consulta', 30);`,
  );
}

function newCommitment(who: string, title: string): boolean {
  return writes(
    who,
    `insert into public.calendar_appointments (organization_id, title, starts_at, ends_at)
       values ('${ORG}', '${title}', now() + interval '1 day', now() + interval '1 day 30 minutes');`,
  );
}

function newException(who: string, owner: string, day: number): boolean {
  return writes(
    who,
    `insert into public.calendar_availability_exceptions (organization_id, user_id, exception_date, reason)
       values ('${ORG}', '${owner}', current_date + ${day}, 'exceção do invariante');`,
  );
}

describe("types of scheduling — business configuration, writes manager+", () => {
  it("the agent does NOT create a schedule type", () => {
    expect(newType(AGENT, "tipo-do-agent")).toBe(false);
  });

  it("...and the manager creates it (otherwise the protection would be the broken feature)", () => {
    expect(newType(MANAGER, "tipo-do-manager")).toBe(true);
  });
});

describe("appointments — the operation of the day, writes agent+", () => {
  it("the viewer does NOT make an appointment", () => {
    expect(newCommitment(VIEWER, "marcado pelo viewer")).toBe(false);
  });

  it("...and the agent scores — it's his job", () => {
    expect(newCommitment(AGENT, "marcado pelo agent")).toBe(true);
  });

  it("but the viewer READS the agenda: the gate is for writing, not for access", () => {
    const howMany = sql(`
      set role authenticated;
      select set_config('request.jwt.claims', '{"sub":"${VIEWER}"}', false);
      select count(*) from public.calendar_appointments where organization_id = '${ORG}';
    `);
    const rows = howMany.split("\n");
    expect(Number(rows[rows.length - 1])).toBeGreaterThan(0);
  });
});

describe("exceptions to the agenda — everyone’s is their own", () => {
  it("the agent writes its OWN exception, without depending on anyone", () => {
    expect(newException(AGENT, AGENT, 10)).toBe(true);
  });

  it("the agent does NOT write someone else's exception", () => {


    expect(newException(OTHERAGENT, AGENT, 11)).toBe(false);
  });

  it("...and the manager writes anyone else's — scale is the job of whoever coordinates", () => {
    expect(newException(MANAGER, AGENT, 12)).toBe(true);
  });
});

describe("the Google mirror — written by no one, not even the admin", () => {
  it("Not even the organization admin writes to calendar_external_events", () => {
    const succeeded = writes(
      ADMIN,
      `insert into public.calendar_external_events
         (organization_id, connection_id, external_calendar_id, external_event_id, starts_at, ends_at)
       values ('${ORG}', '${CONNECTION}', 'primary', 'forjado',
               now() + interval '5 days', now() + interval '5 days 1 hour');`,
    );
    expect(succeeded).toBe(false);
  });

  it("Not even the admin writes to calendar_connection_calendars", () => {
    const succeeded = writes(
      ADMIN,
      `insert into public.calendar_connection_calendars
         (organization_id, connection_id, external_calendar_id, name)
       values ('${ORG}', '${CONNECTION}', 'forjado', 'Agenda forjada');`,
    );
    expect(succeeded).toBe(false);
  });

  it("CONTROL: service_role writes to both — otherwise sync would not exist", () => {


    const before = Number(
      sql(`select count(*) from public.calendar_external_events where organization_id = '${ORG}';`),
    );
    sql(`
      insert into public.calendar_external_events
        (organization_id, connection_id, external_calendar_id, external_event_id, starts_at, ends_at)
      values ('${ORG}', '${CONNECTION}', 'primary', 'do-sync',
              now() + interval '6 days', now() + interval '6 days 1 hour');
    `);
    const after = Number(
      sql(`select count(*) from public.calendar_external_events where organization_id = '${ORG}';`),
    );
    expect(after).toBe(before + 1);
  });
});
