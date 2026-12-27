import { beforeAll, describe, expect, it } from "vitest";

import {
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

const ORG_B = "cccccccc-1913-4000-8000-00000000000b";
const CONTACT_B = "cccccccc-1913-4000-8000-0000000000cb";
const VERSION = "cccccccc-1913-4000-8000-000000000001";
const FLOW = "cccccccc-1913-4000-8000-000000000002";
const FLOW_DISCARD = "cccccccc-1913-4000-8000-000000000003";
const VERSIONB = "cccccccc-1913-4000-8000-00000000000c";
const FLOW_B = "cccccccc-1913-4000-8000-00000000000d";
const REGISTRATION = "cccccccc-1913-4000-8000-000000000011";
const REGISTRATION_DISCARD = "cccccccc-1913-4000-8000-000000000012";
const REGISTRATION_B = "cccccccc-1913-4000-8000-000000000013";
const PREFIX_CREATED = "rls-1913-criado";


const CONTACT_1 = "cccccccc-1913-4000-8000-0000000000c1";
const CONTACT_2 = "cccccccc-1913-4000-8000-0000000000c2";
const CONTACT_3 = "cccccccc-1913-4000-8000-0000000000c3";
const CONTACT_4 = "cccccccc-1913-4000-8000-0000000000c4";

function exists(table: string, id: string): boolean {
  return lastLine(sql(`select exists(select 1 from public.${table} where id = '${id}')::text;`)) === "true";
}

function registrationNew(org: string, flow: string, version: string, contact: string): string {
  return `insert into public.followup_enrollments (organization_id, pointer_id, version_id, contact_id, current_node_id, status)
    values ('${org}', '${flow}', '${version}', '${contact}', 'start', 'paused_handoff')`;
}

beforeAll(() => {
  seedGov();

  sql(`
    delete from public.followup_flow_pointers where name like '${PREFIX_CREATED}%';
    delete from public.followup_enrollments where contact_id in ('${CONTACT_3}', '${CONTACT_4}');

    insert into public.organizations (id, slug, legal_name, display_name) values
      ('${ORG_B}', 'followup-rls-b', 'Followup RLS B', 'Followup RLS B')
      on conflict (id) do nothing;
    insert into public.contacts (id, organization_id, display_name) values
      ('${CONTACT_1}', '${GOV_ORG}', 'Followup RLS contato 1'),
      ('${CONTACT_2}', '${GOV_ORG}', 'Followup RLS contato 2'),
      ('${CONTACT_3}', '${GOV_ORG}', 'Followup RLS contato 3'),
      ('${CONTACT_4}', '${GOV_ORG}', 'Followup RLS contato 4'),
      ('${CONTACT_B}', '${ORG_B}', 'Followup RLS contato B')
      on conflict (id) do nothing;
    insert into public.followup_flow_versions (id, organization_id, graph) values
      ('${VERSION}', '${GOV_ORG}', '{}'::jsonb),
      ('${VERSIONB}', '${ORG_B}', '{}'::jsonb)
      on conflict (id) do nothing;
    insert into public.followup_flow_pointers (id, organization_id, name, status, active_version_id) values
      ('${FLOW}', '${GOV_ORG}', 'rls-1913 fluxo', 'active', '${VERSION}'),
      ('${FLOW_DISCARD}', '${GOV_ORG}', 'rls-1913 descarte', 'draft', null),
      ('${FLOW_B}', '${ORG_B}', 'rls-1913 fluxo B', 'active', '${VERSIONB}')
      on conflict (id) do nothing;
    insert into public.followup_enrollments (id, organization_id, pointer_id, version_id, contact_id, current_node_id, status) values
      ('${REGISTRATION}', '${GOV_ORG}', '${FLOW}', '${VERSION}', '${CONTACT_1}', 'start', 'paused_handoff'),
      ('${REGISTRATION_DISCARD}', '${GOV_ORG}', '${FLOW}', '${VERSION}', '${CONTACT_2}', 'start', 'paused_handoff'),
      ('${REGISTRATION_B}', '${ORG_B}', '${FLOW_B}', '${VERSIONB}', '${CONTACT_B}', 'start', 'paused_handoff')
      on conflict (id) do nothing;
  `);
});

describe("viewer and agent read, but do not write", () => {
  for (const [role, user] of [
    ["viewer", GOV_VIEWER],
    ["agent", GOV_AGENT_A],
  ] as const) {
    it(`⭐ ${role} does not delete the subscription or the stream`, () => {
      expect(writeCountAs(user, `delete from public.followup_enrollments where id = '${REGISTRATION}'`)).toBe(0);
      expect(writeCountAs(user, `delete from public.followup_flow_pointers where id = '${FLOW}'`)).toBe(0);
      expect(exists("followup_enrollments", REGISTRATION)).toBe(true);
      expect(exists("followup_flow_pointers", FLOW)).toBe(true);
    });

    it(`⭐ ${role} does not unsubscribe or turn off the stream`, () => {
      expect(
        writeCountAs(
          user,
          `update public.followup_enrollments set status = 'cancelled', cancel_reason = 'rls-1913', completed_at = now() where id = '${REGISTRATION}'`,
        ),
      ).toBe(0);
      expect(writeCountAs(user, `update public.followup_flow_pointers set status = 'disabled' where id = '${FLOW}'`)).toBe(0);
      expect(lastLine(sql(`select status from public.followup_enrollments where id = '${REGISTRATION}';`))).toBe("paused_handoff");
      expect(lastLine(sql(`select status from public.followup_flow_pointers where id = '${FLOW}';`))).toBe("active");
    });

    it(`⭐ ${role} does not register contact or create flow`, () => {
      expect(writeCountAs(user, registrationNew(GOV_ORG, FLOW, VERSION, CONTACT_4))).toBe(0);
      expect(
        writeCountAs(user, `insert into public.followup_flow_pointers (organization_id, name) values ('${GOV_ORG}', '${PREFIX_CREATED}-${role}')`),
      ).toBe(0);
    });

    it(`${role} reads (GETs are viewer) — positive control`, () => {
      expect(countAs(user, `select count(*) from public.followup_enrollments where id = '${REGISTRATION}';`)).toBe(1);
      expect(countAs(user, `select count(*) from public.followup_flow_pointers where id = '${FLOW}';`)).toBe(1);
    });
  }
});

describe("no one touches another organization", () => {
  it("manager of org A does not read, change, delete or subscribe to org B", () => {
    expect(countAs(GOV_MANAGER, `select count(*) from public.followup_enrollments where id = '${REGISTRATION_B}';`)).toBe(0);
    expect(countAs(GOV_MANAGER, `select count(*) from public.followup_flow_pointers where id = '${FLOW_B}';`)).toBe(0);
    expect(writeCountAs(GOV_MANAGER, `update public.followup_enrollments set cancel_reason = 'rls-1913' where id = '${REGISTRATION_B}'`)).toBe(0);
    expect(writeCountAs(GOV_MANAGER, `delete from public.followup_enrollments where id = '${REGISTRATION_B}'`)).toBe(0);
    expect(writeCountAs(GOV_MANAGER, `delete from public.followup_flow_pointers where id = '${FLOW_B}'`)).toBe(0);
    expect(writeCountAs(GOV_MANAGER, registrationNew(ORG_B, FLOW_B, VERSIONB, CONTACT_B))).toBe(0);
    expect(exists("followup_enrollments", REGISTRATION_B)).toBe(true);
    expect(exists("followup_flow_pointers", FLOW_B)).toBe(true);
  });
});

describe("manager writes (routes are manager) — positive control", () => {
  it("register, change, delete the registration; create, change and delete the flow", () => {
    expect(writeCountAs(GOV_MANAGER, registrationNew(GOV_ORG, FLOW, VERSION, CONTACT_3))).toBe(1);
    expect(writeCountAs(GOV_MANAGER, `update public.followup_enrollments set cancel_reason = 'rls-1913' where id = '${REGISTRATION}'`)).toBe(1);
    expect(writeCountAs(GOV_MANAGER, `delete from public.followup_enrollments where id = '${REGISTRATION_DISCARD}'`)).toBe(1);

    expect(
      writeCountAs(GOV_MANAGER, `insert into public.followup_flow_pointers (organization_id, name) values ('${GOV_ORG}', '${PREFIX_CREATED}-manager')`),
    ).toBe(1);
    expect(writeCountAs(GOV_MANAGER, `update public.followup_flow_pointers set name = 'rls-1913 fluxo renomeado' where id = '${FLOW}'`)).toBe(1);
    expect(writeCountAs(GOV_MANAGER, `delete from public.followup_flow_pointers where id = '${FLOW_DISCARD}'`)).toBe(1);
  });
});
