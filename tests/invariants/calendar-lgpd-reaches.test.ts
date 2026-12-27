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

const ORG = "16bd0000-0000-4000-8000-00000000000a";
const OWNER = "16bd0000-1111-4000-8000-000000000001";
const TARGET = "16bd0000-2222-4000-8000-000000000001";
const NEIGHBOR = "16bd0000-2222-4000-8000-000000000002";

beforeAll(() => {
  sql(`
    insert into auth.users (id, email) values ('${OWNER}', 'lgpd-agenda@invariant.test')
      on conflict (id) do nothing;
    insert into public.organizations (id, slug, legal_name, display_name)
      values ('${ORG}', 'agenda-lgpd', 'Agenda LGPD', 'Agenda LGPD') on conflict (id) do nothing;
    insert into public.contacts (id, organization_id, name) values
      ('${TARGET}',    '${ORG}', 'Maria Silva'),
      ('${NEIGHBOR}', '${ORG}', 'Joao Pereira')
      on conflict (id) do nothing;
  `);

  for (const contact of [TARGET, NEIGHBOR]) {
    sql(`
      insert into public.calendar_appointments
        (organization_id, contact_id, owner_user_id, title, description, notes,
         location_details, starts_at, ends_at, status)
      select '${ORG}', '${contact}', '${OWNER}',
             'Consulta — ' || c.name, 'primeira avaliacao',
             'queixa: dor lombar ha 3 meses', 'Rua das Flores, 100',
             '2026-03-10 14:00:00+00', '2026-03-10 15:00:00+00', 'completed'
        from public.contacts c
       where c.id = '${contact}'
         and not exists (
           select 1 from public.calendar_appointments a where a.contact_id = '${contact}'
         );
    `);
  }
});

function field(contact: string, column: string): string {
  return sql(`select coalesce(${column}::text, '<null>') from public.calendar_appointments
               where contact_id = '${contact}' limit 1;`);
}

describe("LGPD cascade reaches agenda", () => {
  it("BEFORE: the complaint is legible (positive control)", () => {
    expect(field(TARGET, "notes")).toContain("dor lombar");
    expect(field(TARGET, "title")).toContain("Maria");
  });

  it("anonymizing the contact deletes the free text of the appointment", () => {
    sql(`select public.fn_lgpd_cascade_redact_contact('${ORG}', '${TARGET}', gen_random_uuid());`);
    expect(field(TARGET, "notes")).toBe("<null>");
    expect(field(TARGET, "description")).toBe("<null>");
    expect(field(TARGET, "location_details")).toBe("<null>");
    expect(field(TARGET, "title")).toBe("Compromisso anonimizado");
  });

  it("...and PRESERVES what the operation is: time, status and owner", () => {


    expect(field(TARGET, "starts_at")).toContain("2026-03-10");
    expect(field(TARGET, "status")).toBe("completed");
    expect(field(TARGET, "owner_user_id")).toBe(OWNER);
  });

  it("the appointment of OTHER contact is not touched", () => {
    expect(field(NEIGHBOR, "notes")).toContain("dor lombar");
    expect(field(NEIGHBOR, "title")).toContain("Joao");
  });
});
