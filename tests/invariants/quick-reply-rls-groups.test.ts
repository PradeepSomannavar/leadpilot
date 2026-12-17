import { beforeAll, describe, expect, it } from "vitest";

import {
  GOV_ADMIN,
  GOV_AGENT_A,
  GOV_MANAGER,
  GOV_ORG,
  GOV_VIEWER,
  columnExists,
  countAs,
  seedGov,
  sql,
  tableExists,
  writeCountAs,
} from "./gov-helpers";


const ORG_B = "dddddddd-0000-4000-8000-000000000001";
const GROUPA = "dddddddd-1111-4000-8000-000000000001";
const GROUPALIVRE = "dddddddd-1111-4000-8000-000000000002";
const GROUPB = "dddddddd-1111-4000-8000-000000000003";
const RESPONSE = "dddddddd-2222-4000-8000-000000000001";

const count = (where: string) => `select count(*) from public.message_template_groups where ${where};`;

beforeAll(() => {
  seedGov();
  sql(`
    insert into public.organizations (id, slug, legal_name, display_name)
      values ('${ORG_B}', 'gov-inv-b', 'Gov Invariant Org B', 'Gov Inv B')
      on conflict do nothing;

    insert into public.message_template_groups (id, organization_id, name, ordem)
      values
        ('${GROUPA}',      '${GOV_ORG}', 'Atendimento inicial', 1000),
        ('${GROUPALIVRE}','${GOV_ORG}', 'Objeção',             2000),
        ('${GROUPB}',      '${ORG_B}',   'Grupo do vizinho',    1000)
      on conflict (id) do nothing;

    insert into public.message_templates (id, organization_id, title, body, grupo_id, ordem)
      values ('${RESPONSE}', '${GOV_ORG}', 'Prazo de entrega', 'Chega em 5 dias.', '${GROUPA}', 1000)
      on conflict (id) do nothing;
  `);
});

describe("0808 — message_template_groups: schema form", () => {
  it("the link table and column exist", () => {
    expect(tableExists("message_template_groups")).toBe(true);
    expect(columnExists("message_templates", "grupo_id")).toBe(true);
  });

  it("the bond is FK COMPOUND with `on delete set null (grupo_id)`", () => {
    const definition = sql(`
      select pg_get_constraintdef(oid)
        from pg_constraint
       where conname = 'message_templates_grupo_fkey';
    `);
    expect(definition).toContain("FOREIGN KEY (organization_id, grupo_id)");
    expect(definition).toContain("message_template_groups(organization_id, id)");


    expect(definition).toContain("ON DELETE SET NULL (grupo_id)");
  });

  it("the explicit GRANT to `authenticated` is in the catalog — and `anon` has none", () => {
    const privileges = (role: string) =>
      sql(`
        select string_agg(p, ',' order by p) from unnest(array['SELECT','INSERT','UPDATE','DELETE']) as p
         where has_table_privilege('${role}', 'public.message_template_groups', p);
      `);
    expect(privileges("authenticated")).toBe("DELETE,INSERT,SELECT,UPDATE");
    expect(privileges("anon")).toBe("");
  });
});

describe("0808 — message_template_groups: read by role", () => {
  it("POSITIVE CONTROL: viewer, agent, manager and admin read the organization's own group", () => {
    for (const user of [GOV_VIEWER, GOV_AGENT_A, GOV_MANAGER, GOV_ADMIN]) {
      expect(countAs(user, count(`organization_id = '${GOV_ORG}'`))).toBe(2);
    }
  });

  it("no member of A reads B's group — neither does admin", () => {
    for (const user of [GOV_AGENT_A, GOV_ADMIN]) {
      expect(countAs(user, count(`organization_id = '${ORG_B}'`))).toBe(0);
    }
  });

  it("the neighbor's row EXISTS (the zero above is isolation, not empty table)", () => {
    expect(sql(count(`organization_id = '${ORG_B}'`))).toBe("1");
  });

  it("`anon` does not read: permission denied, not empty list", () => {
    expect(() => sql(`set role anon; select count(*) from public.message_template_groups;`)).toThrow(
      /permission denied/,
    );
  });
});

describe("0808 — message_template_groups: written by paper", () => {
  const create = (name: string) =>
    `insert into public.message_template_groups (organization_id, name, ordem)
       values ('${GOV_ORG}', '${name}', 9000)`;

  it("agent does NOT create group", () => {
    expect(writeCountAs(GOV_AGENT_A, create("Grupo do agent"))).toBe(0);
  });

  it("viewer DOES NOT create group", () => {
    expect(writeCountAs(GOV_VIEWER, create("Grupo do viewer"))).toBe(0);
  });

  it("agent DOES NOT rename team group", () => {
    expect(
      writeCountAs(
        GOV_AGENT_A,
        `update public.message_template_groups set name = 'tomado' where id = '${GROUPALIVRE}'`,
      ),
    ).toBe(0);
    expect(sql(`select name from public.message_template_groups where id = '${GROUPALIVRE}';`)).toBe(
      "Objeção",
    );
  });

  it("agent DOES NOT delete team group", () => {
    expect(
      writeCountAs(GOV_AGENT_A, `delete from public.message_template_groups where id = '${GROUPALIVRE}'`),
    ).toBe(0);
    expect(sql(count(`id = '${GROUPALIVRE}'`))).toBe("1");
  });

  it("POSITIVE CONTROL: manager creates, renames and deletes", () => {
    expect(writeCountAs(GOV_MANAGER, create("Grupo do manager"))).toBe(1);
    expect(
      writeCountAs(
        GOV_MANAGER,
        `update public.message_template_groups set name = 'Objeções' where id = '${GROUPALIVRE}'`,
      ),
    ).toBe(1);
    expect(
      writeCountAs(GOV_MANAGER, `delete from public.message_template_groups where id = '${GROUPALIVRE}'`),
    ).toBe(1);
  });

  it("`anon` does not write: permission denied on INSERT", () => {
    expect(() =>
      sql(`set role anon; ${create("Grupo anônimo")};`),
    ).toThrow(/permission denied/);
  });
});

describe("0808 — the link to rapid response", () => {
  it("the composite FK REFUSES response from A pointing to group from B", () => {
    expect(() =>
      sql(`
        insert into public.message_templates (organization_id, title, body, grupo_id)
          values ('${GOV_ORG}', 'Forjada', 'x', '${GROUPB}');
      `),
    ).toThrow(/message_templates_grupo_fkey|violates foreign key/);
  });

  it("deleting the group returns the answer to the flat list — and DOES NOT delete the answer", () => {

    expect(
      writeCountAs(GOV_MANAGER, `delete from public.message_template_groups where id = '${GROUPA}'`),
    ).toBe(1);
    expect(sql(`select grupo_id::text from public.message_templates where id = '${RESPONSE}';`)).toBe(
      "",
    );
    expect(sql(`select count(*) from public.message_templates where id = '${RESPONSE}';`)).toBe("1");
  });
});
