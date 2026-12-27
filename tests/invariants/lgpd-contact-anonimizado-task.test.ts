import { execFileSync } from "node:child_process";

import { beforeAll, describe, expect, it } from "vitest";

const container = process.env.TEST_DB_CONTAINER;
if (!container) throw new Error("TEST_DB_CONTAINER not set — rode via `pnpm test:db`");
const containerName: string = container;

function sql(script: string): string {
  return execFileSync(
    "docker",
    ["exec", "-i", containerName, "psql", "-U", "postgres", "-d", "postgres", "-v", "ON_ERROR_STOP=1", "-tA", "-f", "-"],
    { input: script, encoding: "utf8" },
  ).trim();
}

const ORG = "7a5f0000-0000-4000-8000-00000000000a";
const OWNER = "7a5f0000-1111-4000-8000-000000000001";
const TARGET = "7a5f0000-2222-4000-8000-000000000001";
const NEIGHBOR = "7a5f0000-2222-4000-8000-000000000002";

beforeAll(() => {
  sql(`
    insert into auth.users (id, email) values ('${OWNER}', 'lgpd-tarefa@invariant.test')
      on conflict (id) do nothing;
    insert into public.organizations (id, slug, legal_name, display_name)
      values ('${ORG}', 'tarefa-lgpd', 'Tarefa LGPD', 'Tarefa LGPD') on conflict (id) do nothing;
    insert into public.contacts (id, organization_id, name) values
      ('${TARGET}',    '${ORG}', 'Maria Silva'),
      ('${NEIGHBOR}', '${ORG}', 'Joao Pereira')
      on conflict (id) do nothing;
  `);

  for (const contact of [TARGET, NEIGHBOR]) {
    sql(`
      insert into public.crm_tasks
        (organization_id, contact_id, created_by, title, description, due_date, priority, status)
      select '${ORG}', '${contact}', '${OWNER}',
             'Ligar para ' || c.name || ' confirmar o orcamento',
             'telefone do trabalho, falar com a irma dela',
             '2026-03-10 14:00:00+00', 'high', 'done'
        from public.contacts c
       where c.id = '${contact}'
         and not exists (
           select 1 from public.crm_tasks t where t.contact_id = '${contact}'
         );
    `);
  }
});

function field(contact: string, column: string): string {
  return sql(`select coalesce(${column}::text, '<null>') from public.crm_tasks
               where contact_id = '${contact}' limit 1;`);
}

describe("LGPD anonymization achieves contact tasks", () => {
  it("BEFORE: the name is legible on the task (positive control)", () => {


    expect(field(TARGET, "title")).toContain("Maria");
    expect(field(TARGET, "description")).toContain("irma dela");
  });

  it("anonymizing the contact erases the free text of the task", () => {
    sql(`select public.fn_lgpd_cascade_redact_contact('${ORG}', '${TARGET}', gen_random_uuid());`);
    expect(field(TARGET, "title")).toBe("Tarefa anonimizada");
    expect(field(TARGET, "description")).toBe("<null>");
  });

  it("...and PRESERVES what an operation is: deadline, status and priority", () => {
    expect(field(TARGET, "due_date")).toContain("2026-03-10");
    expect(field(TARGET, "status")).toBe("done");
    expect(field(TARGET, "priority")).toBe("high");
  });

  it("the task of OTHER contact is not touched", () => {
    expect(field(NEIGHBOR, "title")).toContain("Joao");
    expect(field(NEIGHBOR, "description")).toContain("irma dela");
  });
});
