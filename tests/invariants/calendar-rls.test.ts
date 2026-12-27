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
    [
      "exec",
      "-i",
      containerName,
      "psql",
      "-U",
      "postgres",
      "-d",
      "postgres",
      "-v",
      "ON_ERROR_STOP=1",
      "-tA",
      "-f",
      "-",
    ],
    { input: script, encoding: "utf8" },
  ).trim();
}

function count(userId: string, countQuery: string): number {
  const out = sql(`
    set role authenticated;
    select set_config('request.jwt.claims', '{"sub":"${userId}"}', false);
    ${countQuery}
  `);
  const lines = out.split("\n");
  const last = lines[lines.length - 1];
  if (last === undefined || !/^\d+$/.test(last)) {
    throw new Error(`saída inesperada do psql: ${out}`);
  }
  return Number(last);
}



const ORG = "ca1e0da2-0000-4000-8000-00000000000a";
const ORG_B = "ca1e0da2-0000-4000-8000-00000000000b";
const AGENT = "ca1e0da2-1111-4000-8000-00000000000a";
const VIEWER = "ca1e0da2-1111-4000-8000-00000000000c";
const MANAGER = "ca1e0da2-1111-4000-8000-00000000000d";
const AGENT_B = "ca1e0da2-1111-4000-8000-00000000000b";


const TABLES_OF_CALENDAR = [
  "calendar_event_types",
  "calendar_appointments",
  "calendar_availability_exceptions",
  "calendar_connections",
  "calendar_connection_calendars",
  "calendar_external_events",
  "calendar_locations",
] as const;

beforeAll(() => {
  sql(`
    insert into private.app_secrets (name, value)
    values ('nuvemshop_oauth_key', 'chave-sintetica-do-invariante-com-32-mais-chars')
    on conflict (name) do nothing;
  `);

  sql(`
    insert into auth.users (id, email) values
      ('${AGENT}',   'agenda-agent-a@invariant.test'),
      ('${VIEWER}',  'agenda-viewer-a@invariant.test'),
      ('${MANAGER}', 'agenda-mgr-a@invariant.test'),
      ('${AGENT_B}',   'agenda-agent-b@invariant.test')
      on conflict (id) do nothing;

    insert into public.organizations (id, slug, legal_name, display_name) values
      ('${ORG}', 'agenda-inv-a', 'Agenda Invariant A', 'Agenda A'),
      ('${ORG_B}', 'agenda-inv-b', 'Agenda Invariant B', 'Agenda B')
      on conflict (id) do nothing;

    insert into public.user_organizations (user_id, organization_id, role, accepted_at) values
      ('${AGENT}',   '${ORG}', 'agent',   now()),
      ('${VIEWER}',  '${ORG}', 'viewer',  now()),
      ('${MANAGER}', '${ORG}', 'manager', now()),
      ('${AGENT_B}',   '${ORG_B}', 'agent',   now())
      on conflict do nothing;

    -- Um tipo, um compromisso, uma exceção, uma conexão, um calendário e um
    -- evento externo — POR ORGANIZAÇÃO. O dono da conexão é o atendente de
    -- cada lado, de propósito: é o que prova que o dono lê a própria.
    insert into public.calendar_event_types (organization_id, name, slug, category, duration_minutes)
    select v.org, 'Consulta do invariante', 'consulta-invariante', 'consulta', 30
      from (values ('${ORG}'::uuid, '${AGENT}'::uuid), ('${ORG_B}'::uuid, '${AGENT_B}'::uuid)) as v(org, dono)
     where not exists (select 1 from public.calendar_event_types t where t.organization_id = v.org);

    insert into public.calendar_appointments
      (organization_id, title, starts_at, ends_at, owner_user_id, status)
    select v.org, 'Compromisso do invariante',
           now() + interval '2 days', now() + interval '2 days 30 minutes', v.dono, 'confirmed'
      from (values ('${ORG}'::uuid, '${AGENT}'::uuid), ('${ORG_B}'::uuid, '${AGENT_B}'::uuid)) as v(org, dono)
     where not exists (select 1 from public.calendar_appointments a where a.organization_id = v.org);

    insert into public.calendar_availability_exceptions
      (organization_id, user_id, exception_date, is_unavailable, reason)
    select v.org, v.dono, current_date + 3, true, 'feriado do invariante'
      from (values ('${ORG}'::uuid, '${AGENT}'::uuid), ('${ORG_B}'::uuid, '${AGENT_B}'::uuid)) as v(org, dono)
     where not exists (select 1 from public.calendar_availability_exceptions e where e.organization_id = v.org);

    insert into public.calendar_connections
      (organization_id, user_id, provider, account_email, status,
       oauth_access_token_encrypted, token_expires_at)
    select v.org, v.dono, 'google_calendar', 'agenda-' || v.org || '@invariant.test', 'healthy',
           public.fn_encrypt_oauth('token-sintetico-do-invariante'), now() + interval '1 hour'
      from (values ('${ORG}'::uuid, '${AGENT}'::uuid), ('${ORG_B}'::uuid, '${AGENT_B}'::uuid)) as v(org, dono)
     where not exists (select 1 from public.calendar_connections c where c.organization_id = v.org);

    insert into public.calendar_connection_calendars
      (organization_id, connection_id, external_calendar_id, name, is_primary, is_destination)
    select c.organization_id, c.id, 'primary', 'Agenda principal', true, true
      from public.calendar_connections c
     where c.organization_id in ('${ORG}', '${ORG_B}')
       and not exists (
         select 1 from public.calendar_connection_calendars k where k.connection_id = c.id
       );

    insert into public.calendar_external_events
      (organization_id, connection_id, external_calendar_id, external_event_id,
       title, starts_at, ends_at)
    select c.organization_id, c.id, 'primary', 'evt-invariante-' || c.organization_id,
           'Compromisso que veio de fora',
           now() + interval '3 days', now() + interval '3 days 1 hour'
      from public.calendar_connections c
     where c.organization_id in ('${ORG}', '${ORG_B}')
       and not exists (
         select 1 from public.calendar_external_events x where x.connection_id = c.id
       );

    insert into public.calendar_locations (organization_id, address)
    select v.org, 'Sala do invariante'
      from (values ('${ORG}'::uuid), ('${ORG_B}'::uuid)) as v(org)
     where not exists (select 1 from public.calendar_locations l where l.organization_id = v.org);
  `);
});

describe("agenda — isolation between organizations", () => {


  it.each(["calendar_event_types", "calendar_appointments", "calendar_availability_exceptions", "calendar_connection_calendars", "calendar_external_events", "calendar_locations"])(
    "the agent from org A reads its own org at %s (positive control)",
    (table) => {
      const own = count(
        AGENT,
        `select count(*) from public.${table} where organization_id = '${ORG}';`,
      );
      expect(own).toBeGreaterThan(0);
    },
  );

  it.each(TABLES_OF_CALENDAR)("the agent from org A reads ZERO lines from org B in %s", (table) => {
    const neighbor = count(
      AGENT,
      `select count(*) from public.${table} where organization_id = '${ORG_B}';`,
    );
    expect(neighbor).toBe(0);
  });

  it.each(TABLES_OF_CALENDAR)("the agent from org B reads ZERO lines from org A in %s", (table) => {
    const neighbor = count(
      AGENT_B,
      `select count(*) from public.${table} where organization_id = '${ORG}';`,
    );
    expect(neighbor).toBe(0);
  });
});

describe("calendar_connections — the paper gate that the other five don't have", () => {
  it("the OWNER of the connection reads its own, even though it is `agent`", () => {
    const my = count(
      AGENT,
      `select count(*) from public.calendar_connections
        where organization_id = '${ORG}' and user_id = '${AGENT}';`,
    );
    expect(my).toBeGreaterThan(0);
  });

  it("the manager of org A reads the connection of ANOTHER person in org", () => {
    const ofColleague = count(
      MANAGER,
      `select count(*) from public.calendar_connections
        where organization_id = '${ORG}' and user_id = '${AGENT}';`,
    );
    expect(ofColleague).toBeGreaterThan(0);
  });

  it("org A's viewer does NOT read someone else's connection — nor their account email", () => {
    const ofColleague = count(
      VIEWER,
      `select count(*) from public.calendar_connections
        where organization_id = '${ORG}' and user_id = '${AGENT}';`,
    );
    expect(ofColleague).toBe(0);
  });

  it("the viewer READS the rest of the org's own agenda — the gate is only for the connection", () => {
    const calendar = count(
      VIEWER,
      `select count(*) from public.calendar_appointments where organization_id = '${ORG}';`,
    );
    expect(calendar).toBeGreaterThan(0);
  });
});

describe("agenda — the token is never clear", () => {
  it("the recorded access_token does NOT contain the original text", () => {
    const inLight = sql(`
      select count(*) from public.calendar_connections
       where organization_id = '${ORG}'
         and position('token-sintetico-do-invariante' in encode(oauth_access_token_encrypted, 'escape')) > 0;
    `);
    expect(Number(inLight)).toBe(0);
  });

  it("and still decrypt it back, with the key (otherwise the cipher is useless)", () => {
    const devolta = sql(`
      select public.fn_decrypt_oauth(oauth_access_token_encrypted)
        from public.calendar_connections
       where organization_id = '${ORG}' limit 1;
    `);
    expect(devolta).toBe("token-sintetico-do-invariante");
  });
});
