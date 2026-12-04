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

const ORG_B = "cccccccc-3823-4000-8000-00000000000b";
const DECISAO = "cccccccc-3823-4000-8000-000000000001";
const DECISAO_B = "cccccccc-3823-4000-8000-00000000000c";

const BRAND = "cccccccc-3823-4000-8000-0000000000ff";

function decisaoNew(org: string): string {
  return `insert into public.ai_router_decisions (organization_id, outcome, origem, motivo, job_id)
    values ('${org}', 'transferred', 'acao', 'pedido_do_operador', '${BRAND}')`;
}

function outcomeOf(id: string): string {
  return lastLine(sql(`select outcome from public.ai_router_decisions where id = '${id}';`));
}

beforeAll(() => {
  seedGov();
  sql(`
    delete from public.ai_router_decisions where job_id = '${BRAND}';
    insert into public.organizations (id, slug, legal_name, display_name) values
      ('${ORG_B}', 'trilha-roteador-3823-b', 'Trilha Roteador 3823 B', 'Trilha Roteador 3823 B')
      on conflict (id) do nothing;
    insert into public.ai_router_decisions (id, organization_id, outcome) values
      ('${DECISAO}', '${GOV_ORG}', 'no_match'),
      ('${DECISAO_B}', '${ORG_B}', 'no_match')
      on conflict (id) do update set outcome = 'no_match';
  `);
});

describe("no organization paper writes on track by session", () => {
  for (const [role, user] of [
    ["viewer", GOV_VIEWER],
    ["agent", GOV_AGENT_A],
    ["manager", GOV_MANAGER],
    ["admin", GOV_ADMIN],
  ] as const) {
    it(`⭐ ${role} does not record, does not rewrite and does not delete decisions`, () => {
      expect(writeCountAs(user, decisaoNew(GOV_ORG))).toBe(0);
      expect(
        writeCountAs(user, `update public.ai_router_decisions set outcome = 'transferred' where id = '${DECISAO}'`),
      ).toBe(0);
      expect(writeCountAs(user, `delete from public.ai_router_decisions where id = '${DECISAO}'`)).toBe(0);
      expect(outcomeOf(DECISAO)).toBe("no_match");
      expect(lastLine(sql(`select count(*) from public.ai_router_decisions where job_id = '${BRAND}';`))).toBe("0");
    });

    it(`${role} reads the organization's own track — positive control`, () => {
      expect(countAs(user, `select count(*) from public.ai_router_decisions where id = '${DECISAO}';`)).toBe(1);
    });
  }
});

describe("no one reads another organization", () => {
  it("admin of org A does not see org B's decision", () => {
    expect(countAs(GOV_ADMIN, `select count(*) from public.ai_router_decisions where id = '${DECISAO_B}';`)).toBe(0);
  });
});

describe("server writes — positive control", () => {
  it("service_role inserts the trail line", () => {
    const out = sql(`
      set role service_role;
      with w as (${decisaoNew(GOV_ORG)} returning 1) select count(*) from w;
    `);
    expect(lastLine(out)).toBe("1");
  });
});
