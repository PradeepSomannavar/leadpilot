import { beforeAll, describe, expect, it } from "vitest";

import {
  GOV_ADMIN,
  GOV_AGENT_A,
  GOV_MANAGER,
  GOV_ORG,
  GOV_VIEWER,
  countAs,
  seedGov,
  sql,
  writeCountAs,
} from "./gov-helpers";

beforeAll(() => {
  seedGov();
  sql(`
    delete from public.org_voice_calls where organization_id = '${GOV_ORG}';
    insert into public.org_voice_calls (organization_id, enabled)
      values ('${GOV_ORG}', false);
  `);
});

describe("writing to org_voice_calls requires admin", () => {
  for (const [label, user] of [
    ["viewer", GOV_VIEWER],
    ["agent", GOV_AGENT_A],
    ["manager", GOV_MANAGER],
  ] as const) {
    it(`${label} DOES NOT connect the organization's voice call`, () => {
      const writes = writeCountAs(
        user,
        `update public.org_voice_calls set enabled = true
           where organization_id = '${GOV_ORG}'`,
      );
      expect(
        writes,
        `${label} autorizou vincular um segundo aparelho ao número da empresa`,
      ).toBe(0);
    });

    it(`${label} DOES NOT create the line by INSERT`, () => {
      const writes = writeCountAs(
        user,
        `insert into public.org_voice_calls (organization_id, enabled)
           values ('${GOV_ORG}', true)
           on conflict (organization_id) do update set enabled = true`,
      );
      expect(writes).toBe(0);
    });
  }

  it("admin calls", () => {
    const writes = writeCountAs(
      GOV_ADMIN,
      `update public.org_voice_calls set enabled = true
         where organization_id = '${GOV_ORG}'`,
    );
    expect(writes).toBe(1);
  });

  it("reading is org-flat: whoever responds can see the status", () => {
    expect(countAs(GOV_VIEWER, `select 1 from public.org_voice_calls where organization_id = '${GOV_ORG}'`)).toBe(1);
  });
});
