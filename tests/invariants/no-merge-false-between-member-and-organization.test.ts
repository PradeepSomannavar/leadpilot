import { execFileSync } from "node:child_process";

import { describe, expect, it } from "vitest";

const container = process.env.TEST_DB_CONTAINER;
if (!container) {
  throw new Error(
    "TEST_DB_CONTAINER not set — rode esta suíte via `pnpm test:db` (scripts/test-db.sh)",
  );
}
const containerName: string = container;

function sql(query: string): string {
  return execFileSync(
    "docker",
    ["exec", "-i", containerName, "psql", "-U", "postgres", "-d", "postgres", "-v", "ON_ERROR_STOP=1", "-tA", "-f", "-"],
    { input: query, encoding: "utf8" },
  ).trim();
}

function tablesWhosePkCoversFkTo(target: string): string[] {
  const output = sql(`
    select distinct pk.conrelid::regclass::text
      from pg_constraint pk
      join pg_constraint fk on fk.conrelid = pk.conrelid
                           and fk.contype = 'f'
                           and fk.confrelid = '${target}'::regclass
                           and fk.conkey <@ pk.conkey
     where pk.contype = 'p'
       and pk.connamespace = 'public'::regnamespace
     order by 1;
  `);
  return output ? output.split("\n") : [];
}

describe("fake join user_organizations <-> organizations", () => {
  it("the probe sees the table that connects member to service (guard against dead instrument)", () => {
    expect(tablesWhosePkCoversFkTo("public.user_organizations")).toContain(
      "calendar_service_professionals",
    );
  });

  it("no public PK covers FK for organizations and user_organizations at the same time", () => {
    const toMember = new Set(tablesWhosePkCoversFkTo("public.user_organizations"));
    const ambas = tablesWhosePkCoversFkTo("public.organizations").filter((t) => toMember.has(t));
    expect(ambas).toEqual([]);
  });
});
