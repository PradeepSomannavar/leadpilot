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
    [
      "exec", "-i", containerName, "psql", "-U", "postgres", "-d", "postgres",
      "-v", "ON_ERROR_STOP=1", "-tA", "-f", "-",
    ],
    { input: script, encoding: "utf8" },
  ).trim();
}

function user(userId: string, script: string): string {
  return sql(`
    set role authenticated;
    select set_config('request.jwt.claims', '{"sub":"${userId}"}', false);
    ${script}
  `);
}

function inDatabase(script: string): string {
  return sql(`reset role;\n${script}`).split("\n").pop() ?? "";
}

const ORG = "dddddddd-0553-4000-8000-00000000000a";
const MANAGER = "dddddddd-0553-4000-8000-0000000000a1";
const AGENT = "dddddddd-0553-4000-8000-0000000000a2";

beforeAll(() => {
  sql(`
    insert into auth.users (id, email) values
      ('${MANAGER}', 'catalogo-0553-mgr@invariant.test'),
      ('${AGENT}',   'catalogo-0553-agent@invariant.test')
      on conflict (id) do nothing;
    insert into public.organizations (id, slug, legal_name, display_name)
      values ('${ORG}', 'catalogo-0553', 'Catalogo 0553', 'Catalogo 0553')
      on conflict (id) do nothing;
    insert into public.user_organizations (user_id, organization_id, role, accepted_at) values
      ('${MANAGER}', '${ORG}', 'manager', now()),
      ('${AGENT}',   '${ORG}', 'agent',   now())
      on conflict do nothing;
  `);
});

describe("catalog_products — reading does not evaluate the write rule", () => {
  it("catalog count plan does not call fn_role_at_least nor _full", () => {
    const plan = user(
      MANAGER,
      `explain (costs off, verbose) select count(*) from public.catalog_products
        where organization_id = '${ORG}' and nome ilike '%iphone%';`,
    );

    expect(plan).toContain("fn_user_org_ids");
    expect(plan).not.toContain("fn_role_at_least");
    expect(plan).not.toContain("fn_is_platform_admin_full");
  });

  it("no policy other than reading is valid for SELECT", () => {
    const n = inDatabase(`
      select count(*) from pg_policies
       where schemaname = 'public' and tablename = 'catalog_products'
         and cmd in ('ALL', 'SELECT') and policyname <> 'catalog_products_select';
    `);
    expect(n).toBe("0");
  });

  it("the manager REGISTERS and DELETES; the agent does not erase (the trio covers what for all covered)", () => {
    const howMany = () =>
      inDatabase(`select count(*) from public.catalog_products where codigo = 'INV-0553';`);

    user(
      MANAGER,
      `insert into public.catalog_products (organization_id, codigo, nome, preco_cents)
         values ('${ORG}', 'INV-0553', 'Sonda da 0553', 100) on conflict do nothing;`,
    );
    expect(howMany()).toBe("1");

    user(
      AGENT,
      `do $$ begin
         delete from public.catalog_products where organization_id = '${ORG}' and codigo = 'INV-0553';
       exception when others then null; end $$;`,
    );
    expect(howMany()).toBe("1");

    user(
      MANAGER,
      `delete from public.catalog_products where organization_id = '${ORG}' and codigo = 'INV-0553';`,
    );
    expect(howMany()).toBe("0");
  });
});
