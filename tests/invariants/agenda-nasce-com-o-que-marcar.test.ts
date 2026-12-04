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

const ORG_NEW = "5eed0000-0000-4000-8000-00000000000a";

function types(org: string): string[] {
  return sql(`select slug from public.calendar_event_types
               where organization_id = '${org}' order by position;`)
    .split("\n").map((s) => s.trim()).filter(Boolean);
}

beforeAll(() => {
  sql(`insert into public.organizations (id, slug, legal_name, display_name)
       values ('${ORG_NEW}', 'agenda-seed', 'Agenda Seed', 'Agenda Seed')
       on conflict (id) do nothing;`);
});

describe("the agenda is born with what to mark", () => {
  it("NEW organization is born with the floor — it is the trigger", () => {
    expect(types(ORG_NEW)).toEqual(["consulta", "reuniao", "atendimento"]);
  });

  it("seeded types are VALID against category CHECK", () => {
    const valid = sql(`select count(*) from public.calendar_event_types
                          where organization_id = '${ORG_NEW}'
                            and category in ('consulta','procedimento','retorno','visita',
                                             'vistoria','reuniao','call','orcamento',
                                             'demonstracao','outro');`);
    expect(Number(valid)).toBe(3);
  });

  it("EVERY bank organization has at least one type — it's backfill", () => {


    const empty = sql(`select count(*) from public.organizations o
                         where not exists (
                           select 1 from public.calendar_event_types t
                            where t.organization_id = o.id
                         );`);
    expect(Number(empty)).toBe(0);
  });

  it("what the owner EDITED survives re-seeding", () => {
    sql(`update public.calendar_event_types
            set name = 'Consulta de avaliação', duration_minutes = 50
          where organization_id = '${ORG_NEW}' and slug = 'consulta';`);
    sql(`select public.fn_semear_tipos_de_agendamento('${ORG_NEW}');`);
    const name = sql(`select name from public.calendar_event_types
                       where organization_id = '${ORG_NEW}' and slug = 'consulta';`);
    const duration = sql(`select duration_minutes from public.calendar_event_types
                          where organization_id = '${ORG_NEW}' and slug = 'consulta';`);
    expect(name).toBe("Consulta de avaliação");
    expect(duration).toBe("50");
  });

  it("...and reseeding doesn't duplicate", () => {
    expect(types(ORG_NEW).length).toBe(3);
  });
});
