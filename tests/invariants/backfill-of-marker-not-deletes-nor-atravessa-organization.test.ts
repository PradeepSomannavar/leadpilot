import { execFileSync } from "node:child_process";
import { readFileSync } from "node:fs";

import { beforeAll, afterAll, describe, expect, it } from "vitest";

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
    [
      "exec", "-i", containerName, "psql", "-U", "postgres", "-d", "postgres",
      "-v", "ON_ERROR_STOP=1", "-tA", "-f", "-",
    ],
    { input: script, encoding: "utf8" },
  ).trim();
}

const ORG = "dddddddd-0335-4000-8000-00000000000a";
const ORG_B = "dddddddd-0335-4000-8000-00000000000b";
const CONTACT = "dddddddd-0335-4000-8000-0000000000a1";
const CONTACT_B = "dddddddd-0335-4000-8000-0000000000b1";

const BACKFILL = (() => {
  const file = readFileSync(
    "supabase/migrations/20260919160000_0335_marcador_do_contato_normalizado.sql",
    "utf8",
  );
  return file.slice(file.indexOf("update public.contacts c"));
})();

const tagsOf = (id: string): string =>
  sql(`select coalesce(array_to_string(tags, ','), '') from public.contacts where id = '${id}';`);

beforeAll(() => {
  sql(`
    insert into public.organizations (id, slug, display_name, legal_name)
      values ('${ORG}', 'org-backfill-0335-a', 'Org A', 'Org A'),
             ('${ORG_B}', 'org-backfill-0335-b', 'Org B', 'Org B')
      on conflict (id) do nothing;
    delete from public.contacts where id in ('${CONTACT}', '${CONTACT_B}');
    insert into public.contacts (id, organization_id, name, phone_number, tags)
      values ('${CONTACT}', '${ORG}', 'Contato A', '+5511900000335',
              array['VIP', ' Suporte ']),
             ('${CONTACT_B}', '${ORG_B}', 'Contato B', '+5511900000336',
              array['vip', 'Cliente']);
  `);
});

afterAll(() => {
  sql(`
    delete from public.contacts where id in ('${CONTACT}', '${CONTACT_B}');
    delete from public.organizations where id in ('${ORG}', '${ORG_B}');
  `);
});

describe("backfill do marcador normalizado (0335)", () => {
  it("each contact retains ALL its markers, even with 'vip' in both organizations", () => {
    sql(BACKFILL);

    expect(tagsOf(CONTACT), "contato A perdeu marcador").toBe("vip,suporte");
    expect(tagsOf(CONTACT_B), "contato B perdeu marcador (dedup atravessou a organização)").toBe(
      "vip,cliente",
    );
  });

  it("second run doesn't change anything — the baseline is reapplied in every update", () => {
    sql(BACKFILL);
    const afterOfFirst = [tagsOf(CONTACT), tagsOf(CONTACT_B)];
    sql(BACKFILL);
    expect([tagsOf(CONTACT), tagsOf(CONTACT_B)]).toEqual(afterOfFirst);
  });
});
