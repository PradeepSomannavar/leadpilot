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
  const out = sql(`
    set role authenticated;
    select set_config('request.jwt.claims', '{"sub":"${userId}"}', false);
    ${script}
  `);
  return out.split("\n").pop() ?? "";
}


function inDatabase(script: string): string {
  return sql(`reset role;\n${script}`).split("\n").pop() ?? "";
}


const ORG = "dddddddd-0000-4000-8000-00000000000a";
const ORG_B = "dddddddd-0000-4000-8000-00000000000b";
const MANAGER = "dddddddd-1111-4000-8000-00000000000a";
const AGENT = "dddddddd-1111-4000-8000-00000000000c";
const MANAGER_B = "dddddddd-1111-4000-8000-00000000000b";

const PRICE_ORIGINAL = 549900;

beforeAll(() => {
  sql(`
    insert into auth.users (id, email) values
      ('${MANAGER}', 'catalogo-mgr-a@invariant.test'),
      ('${AGENT}',   'catalogo-agent-a@invariant.test'),
      ('${MANAGER_B}', 'catalogo-mgr-b@invariant.test')
      on conflict (id) do nothing;

    insert into public.organizations (id, slug, legal_name, display_name) values
      ('${ORG}', 'catalogo-inv-a', 'Catalogo Invariant A', 'Catalogo A'),
      ('${ORG_B}', 'catalogo-inv-b', 'Catalogo Invariant B', 'Catalogo B')
      on conflict (id) do nothing;

    insert into public.user_organizations (user_id, organization_id, role, accepted_at) values
      ('${MANAGER}', '${ORG}', 'manager', now()),
      ('${AGENT}',   '${ORG}', 'agent',   now()),
      ('${MANAGER_B}', '${ORG_B}', 'manager', now())
      on conflict do nothing;

    insert into public.catalog_products (organization_id, codigo, nome, preco_cents)
    select v.org, 'INV-IP15', 'iPhone 15 128GB (invariante)', ${PRICE_ORIGINAL}
      from (values ('${ORG}'::uuid), ('${ORG_B}'::uuid)) as v(org)
     where not exists (
       select 1 from public.catalog_products p
        where p.organization_id = v.org and p.codigo = 'INV-IP15'
     );
  `);
});

describe("catalog_products — who reads and who changes price", () => {
  it("the org's agent READS the org's own catalog (it is the role of the person who serves)", () => {
    const read = user(
      AGENT,
      `select count(*) from public.catalog_products where organization_id = '${ORG}';`,
    );
    expect(Number(read)).toBeGreaterThan(0);
  });

  it("the agent from org A reads ZERO products from org B", () => {
    const neighbor = user(
      AGENT,
      `select count(*) from public.catalog_products where organization_id = '${ORG_B}';`,
    );
    expect(neighbor).toBe("0");
  });

  it("the agent DOES NOT change the price — the case that separates this table from that of Nuvemshop", () => {
    user(
      AGENT,
      `do $$ begin
         update public.catalog_products set preco_cents = 1
          where organization_id = '${ORG}' and codigo = 'INV-IP15';
       exception when others then null; end $$;
       select 1;`,
    );

    const price = inDatabase(
      `select preco_cents from public.catalog_products
        where organization_id = '${ORG}' and codigo = 'INV-IP15';`,
    );
    expect(price).toBe(String(PRICE_ORIGINAL));
  });

  it("the agent also does not REGISTER the product", () => {
    user(
      AGENT,
      `do $$ begin
         insert into public.catalog_products (organization_id, codigo, nome, preco_cents)
           values ('${ORG}', 'INV-FORJADO', 'Forjado pelo agent', 100);
       exception when others then null; end $$;
       select 1;`,
    );

    const forjados = inDatabase(
      `select count(*) from public.catalog_products where codigo = 'INV-FORJADO';`,
    );
    expect(forjados).toBe("0");
  });

  it("the manager of org A CHANGES the price (positive control — the policy is not a wall)", () => {


    user(
      MANAGER,
      `update public.catalog_products set preco_cents = ${PRICE_ORIGINAL + 100}
        where organization_id = '${ORG}' and codigo = 'INV-IP15';
       select 1;`,
    );

    const price = inDatabase(
      `select preco_cents from public.catalog_products
        where organization_id = '${ORG}' and codigo = 'INV-IP15';`,
    );
    expect(price).toBe(String(PRICE_ORIGINAL + 100));
  });

  it("the manager of org A does not change the price of org B", () => {


    user(
      MANAGER,
      `do $$ begin
         update public.catalog_products set preco_cents = 1
          where organization_id = '${ORG_B}' and codigo = 'INV-IP15';
       exception when others then null; end $$;
       select 1;`,
    );

    const price = inDatabase(
      `select preco_cents from public.catalog_products
        where organization_id = '${ORG_B}' and codigo = 'INV-IP15';`,
    );
    expect(price).toBe(String(PRICE_ORIGINAL));
  });

  it("the manager of org B changes his (positive control on the other side)", () => {
    user(
      MANAGER_B,
      `update public.catalog_products set preco_cents = ${PRICE_ORIGINAL + 7}
        where organization_id = '${ORG_B}' and codigo = 'INV-IP15';
       select 1;`,
    );

    const price = inDatabase(
      `select preco_cents from public.catalog_products
        where organization_id = '${ORG_B}' and codigo = 'INV-IP15';`,
    );
    expect(price).toBe(String(PRICE_ORIGINAL + 7));
  });

  it("the anon key does not reach the catalog — revoke, not just the policy", () => {
    const canRead = inDatabase(`
      select count(*) from information_schema.role_table_grants
       where table_schema = 'public' and table_name = 'catalog_products' and grantee = 'anon';
    `);
    expect(canRead).toBe("0");
  });
});
