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


function brand(fields: string): boolean {
  try {
    sql(`insert into public.calendar_appointments ${fields};`);
    return true;
  } catch {
    return false;
  }
}

const ORG = "dd000000-0000-4000-8000-00000000000a";
const OWNER = "dd000000-1111-4000-8000-000000000001";
const OTHERDONO = "dd000000-1111-4000-8000-000000000002";
const WHEN = "2026-11-10 14:00:00+00";

function base(owner: string | null, start: string, end: string, status = "confirmed"): string {
  const d = owner === null ? "null" : `'${owner}'`;
  return `(organization_id, owner_user_id, title, starts_at, ends_at, status)
          values ('${ORG}', ${d}, 'compromisso', '${start}', '${end}', '${status}')`;
}

beforeAll(() => {
  sql(`
    insert into auth.users (id, email) values
      ('${OWNER}', 'dup-dono@invariant.test'),
      ('${OTHERDONO}', 'dup-outro@invariant.test')
      on conflict (id) do nothing;
    insert into public.organizations (id, slug, legal_name, display_name)
      values ('${ORG}', 'agenda-dup', 'Agenda Dup', 'Agenda Dup')
      on conflict (id) do nothing;
    delete from public.calendar_appointments where organization_id = '${ORG}';
  `);
});

describe("the guard bars the double click", () => {
  it("the first appointment enters (positive control)", () => {
    expect(brand(base(OWNER, WHEN, "2026-11-10 15:00:00+00"))).toBe(true);
  });

  it("the second, same owner and SAME INSTANT, is refused", () => {
    expect(brand(base(OWNER, WHEN, "2026-11-10 15:00:00+00"))).toBe(false);
  });

  it("but canceling the first RELEASES the instant — the guard is only over what is standing", () => {
    sql(`
      update public.calendar_appointments
         set status = 'cancelled', cancelled_at = now()
       where organization_id = '${ORG}' and owner_user_id = '${OWNER}';
    `);
    expect(brand(base(OWNER, WHEN, "2026-11-10 15:00:00+00"))).toBe(true);
  });
});

describe("what custody DOES NOT bar — and this is where it distinguishes itself from what was refused", () => {
  it("FITTING by overlapping remains permitted: 2pm-3pm and 2:30pm-3:30pm, same owner", () => {


    expect(
      brand(base(OWNER, "2026-11-10 14:30:00+00", "2026-11-10 15:30:00+00")),
    ).toBe(true);
  });

  it("two DIFFERENT attendants at the same moment: they both enter", () => {
    expect(brand(base(OTHERDONO, WHEN, "2026-11-10 15:00:00+00"))).toBe(true);
  });

  it("the same owner at a different time: enter", () => {
    expect(brand(base(OWNER, "2026-11-10 16:00:00+00", "2026-11-10 17:00:00+00"))).toBe(true);
  });

  it("two WITHOUT an owner at the same moment both enter — declared range, not carelessness", () => {
    expect(brand(base(null, "2026-11-10 18:00:00+00", "2026-11-10 19:00:00+00"))).toBe(true);
    expect(brand(base(null, "2026-11-10 18:00:00+00", "2026-11-10 19:00:00+00"))).toBe(true);
  });
});
