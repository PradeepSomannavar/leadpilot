import { beforeAll, describe, expect, it } from "vitest";

import {
  GOV_ADMIN,
  GOV_AGENT_A,
  GOV_MANAGER,
  GOV_ORG,
  GOV_VIEWER,
  countAs,
  lastLine,
  seedGov,
  sql,
  writeCountAs,
} from "./gov-helpers";

const ORG_B = "cccccccc-1915-4000-8000-00000000000b";
const CONTACT_B = "cccccccc-1915-4000-8000-0000000000cb";
const CONTACT = "cccccccc-1915-4000-8000-0000000000ca";
const VERSION = "cccccccc-1915-4000-8000-000000000001";
const VERSIONDESCARTE = "cccccccc-1915-4000-8000-000000000002";
const VERSIONB = "cccccccc-1915-4000-8000-00000000000c";
const FLOW = "cccccccc-1915-4000-8000-000000000003";
const FLOW_B = "cccccccc-1915-4000-8000-00000000000d";
const REGISTRATION = "cccccccc-1915-4000-8000-000000000011";
const REGISTRATION_B = "cccccccc-1915-4000-8000-000000000013";
const EVENT = "cccccccc-1915-4000-8000-000000000021";
const EVENTB = "cccccccc-1915-4000-8000-000000000023";

const BRAND = "rls-1915";

function exists(table: string, id: string): boolean {
  return lastLine(sql(`select exists(select 1 from public.${table} where id = '${id}')::text;`)) === "true";
}


function eventNew(org: string, enrollment: string): string {
  return `insert into public.followup_enrollment_events (organization_id, enrollment_id, node_id, event_type, payload)
    values ('${org}', '${enrollment}', 'start', 'cancelled_manual', '{"marca":"${BRAND}"}'::jsonb)`;
}

function versionNew(org: string): string {
  return `insert into public.followup_flow_versions (organization_id, graph) values ('${org}', '{"marca":"${BRAND}"}'::jsonb)`;
}

beforeAll(() => {
  seedGov();

  sql(`
    delete from public.followup_enrollment_events where payload->>'marca' = '${BRAND}';
    delete from public.followup_flow_versions where graph->>'marca' = '${BRAND}';

    insert into public.organizations (id, slug, legal_name, display_name) values
      ('${ORG_B}', 'followup-rls-1915-b', 'Followup RLS 1915 B', 'Followup RLS 1915 B')
      on conflict (id) do nothing;
    insert into public.contacts (id, organization_id, display_name) values
      ('${CONTACT}', '${GOV_ORG}', 'Followup RLS 1915 contato A'),
      ('${CONTACT_B}', '${ORG_B}', 'Followup RLS 1915 contato B')
      on conflict (id) do nothing;
    insert into public.followup_flow_versions (id, organization_id, graph) values
      ('${VERSION}', '${GOV_ORG}', '{}'::jsonb),
      ('${VERSIONDESCARTE}', '${GOV_ORG}', '{}'::jsonb),
      ('${VERSIONB}', '${ORG_B}', '{}'::jsonb)
      on conflict (id) do nothing;
    insert into public.followup_flow_pointers (id, organization_id, name, status, active_version_id) values
      ('${FLOW}', '${GOV_ORG}', 'rls-1915 fluxo', 'active', '${VERSION}'),
      ('${FLOW_B}', '${ORG_B}', 'rls-1915 fluxo B', 'active', '${VERSIONB}')
      on conflict (id) do nothing;
    insert into public.followup_enrollments (id, organization_id, pointer_id, version_id, contact_id, current_node_id, status) values
      ('${REGISTRATION}', '${GOV_ORG}', '${FLOW}', '${VERSION}', '${CONTACT}', 'start', 'paused_handoff'),
      ('${REGISTRATION_B}', '${ORG_B}', '${FLOW_B}', '${VERSIONB}', '${CONTACT_B}', 'start', 'paused_handoff')
      on conflict (id) do nothing;
    insert into public.followup_enrollment_events (id, organization_id, enrollment_id, node_id, event_type, payload) values
      ('${EVENT}', '${GOV_ORG}', '${REGISTRATION}', 'start', 'paused_manual', '{}'::jsonb),
      ('${EVENTB}', '${ORG_B}', '${REGISTRATION_B}', 'start', 'paused_manual', '{}'::jsonb)
      on conflict (id) do nothing;
  `);
});

describe("viewer and agent read, but do not write", () => {
  for (const [role, user] of [
    ["viewer", GOV_VIEWER],
    ["agent", GOV_AGENT_A],
  ] as const) {
    it(`⭐ ${role} does not erase or rewrite the track`, () => {
      expect(writeCountAs(user, `delete from public.followup_enrollment_events where id = '${EVENT}'`)).toBe(0);
      expect(
        writeCountAs(user, `update public.followup_enrollment_events set event_type = 'cancelled_manual' where id = '${EVENT}'`),
      ).toBe(0);
      expect(lastLine(sql(`select event_type from public.followup_enrollment_events where id = '${EVENT}';`))).toBe(
        "paused_manual",
      );
    });

    it(`⭐ ${role} does not record event on the track`, () => {
      expect(writeCountAs(user, eventNew(GOV_ORG, REGISTRATION))).toBe(0);
    });

    it(`⭐ ${role} does not delete, change or create stream version`, () => {
      expect(writeCountAs(user, `delete from public.followup_flow_versions where id = '${VERSIONDESCARTE}'`)).toBe(0);
      expect(
        writeCountAs(user, `update public.followup_flow_versions set graph = '{"x":1}'::jsonb where id = '${VERSION}'`),
      ).toBe(0);
      expect(writeCountAs(user, versionNew(GOV_ORG))).toBe(0);
      expect(exists("followup_flow_versions", VERSIONDESCARTE)).toBe(true);
      expect(lastLine(sql(`select graph::text from public.followup_flow_versions where id = '${VERSION}';`))).toBe("{}");
    });

    it(`${role} reads the track and versions (GETs are viewer) — positive control`, () => {
      expect(countAs(user, `select count(*) from public.followup_enrollment_events where id = '${EVENT}';`)).toBe(1);
      expect(countAs(user, `select count(*) from public.followup_flow_versions where id = '${VERSION}';`)).toBe(1);
    });
  }
});

describe("the track is append-only for the entire team", () => {
  for (const [role, user] of [
    ["manager", GOV_MANAGER],
    ["admin", GOV_ADMIN],
  ] as const) {
    it(`⭐ ${role} does not delete or rewrite events; also does not create or change version`, () => {
      expect(writeCountAs(user, `delete from public.followup_enrollment_events where id = '${EVENT}'`)).toBe(0);
      expect(
        writeCountAs(user, `update public.followup_enrollment_events set event_type = 'cancelled_manual' where id = '${EVENT}'`),
      ).toBe(0);
      expect(writeCountAs(user, versionNew(GOV_ORG))).toBe(0);
      expect(
        writeCountAs(user, `update public.followup_flow_versions set graph = '{"x":1}'::jsonb where id = '${VERSION}'`),
      ).toBe(0);
      expect(lastLine(sql(`select event_type from public.followup_enrollment_events where id = '${EVENT}';`))).toBe(
        "paused_manual",
      );
      expect(lastLine(sql(`select graph::text from public.followup_flow_versions where id = '${VERSION}';`))).toBe("{}");
    });
  }
});

describe("no one touches another organization", () => {
  it("manager of org A does not read, write or delete the track and versions of org B", () => {
    expect(countAs(GOV_MANAGER, `select count(*) from public.followup_enrollment_events where id = '${EVENTB}';`)).toBe(0);
    expect(countAs(GOV_MANAGER, `select count(*) from public.followup_flow_versions where id = '${VERSIONB}';`)).toBe(0);
    expect(writeCountAs(GOV_MANAGER, eventNew(ORG_B, REGISTRATION_B))).toBe(0);
    expect(writeCountAs(GOV_MANAGER, `delete from public.followup_flow_versions where id = '${VERSIONB}'`)).toBe(0);
    expect(exists("followup_flow_versions", VERSIONB)).toBe(true);
  });
});

describe("manager does what routes do — positive control", () => {
  it("records the manual intervention event and deletes the version (DELETE from the flow)", () => {
    expect(writeCountAs(GOV_MANAGER, eventNew(GOV_ORG, REGISTRATION))).toBe(1);
    expect(writeCountAs(GOV_MANAGER, `delete from public.followup_flow_versions where id = '${VERSIONDESCARTE}'`)).toBe(1);
    expect(exists("followup_flow_versions", VERSIONDESCARTE)).toBe(false);
  });
});
