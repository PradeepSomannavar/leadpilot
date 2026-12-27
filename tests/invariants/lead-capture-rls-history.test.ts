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

function count(userId: string, countQuery: string): number {
  const out = sql(`
    set role authenticated;
    select set_config('request.jwt.claims', '{"sub":"${userId}"}', false);
    ${countQuery}
  `);
  const lines = out.split("\n");
  const last = lines[lines.length - 1];
  if (last === undefined || !/^\d+$/.test(last)) {
    throw new Error(`saída inesperada do psql: ${out}`);
  }
  return Number(last);
}



const ORG = "cccccccc-0000-4000-8000-00000000000a";
const ORG_B = "cccccccc-0000-4000-8000-00000000000b";
const MANAGER = "cccccccc-1111-4000-8000-00000000000a";
const VIEWER = "cccccccc-1111-4000-8000-00000000000c";
const MANAGER_B = "cccccccc-1111-4000-8000-00000000000b";

beforeAll(() => {
  sql(`
    insert into auth.users (id, email) values
      ('${MANAGER}', 'captacao-mgr-a@invariant.test'),
      ('${VIEWER}',  'captacao-viewer-a@invariant.test'),
      ('${MANAGER_B}', 'captacao-mgr-b@invariant.test')
      on conflict (id) do nothing;

    insert into public.organizations (id, slug, legal_name, display_name) values
      ('${ORG}', 'captacao-inv-a', 'Captacao Invariant A', 'Captacao A'),
      ('${ORG_B}', 'captacao-inv-b', 'Captacao Invariant B', 'Captacao B')
      on conflict (id) do nothing;

    insert into public.user_organizations (user_id, organization_id, role, accepted_at) values
      ('${MANAGER}', '${ORG}', 'manager', now()),
      ('${VIEWER}',  '${ORG}', 'viewer',  now()),
      ('${MANAGER_B}', '${ORG_B}', 'manager', now())
      on conflict do nothing;

    -- Uma captação por organização, com PII sintética.
    insert into public.webhook_lead_captures
      (organization_id, source_name, outcome, captured_name, captured_phone, fields, remote_ip)
    select v.org, 'Landing do invariante', 'criado', 'Fulano Sintetico', '+5511900000000',
           '{"segmento":"clinica"}'::jsonb, '203.0.113.7'::inet
      from (values ('${ORG}'::uuid), ('${ORG_B}'::uuid)) as v(org)
     where not exists (
       select 1 from public.webhook_lead_captures w where w.organization_id = v.org
     );
  `);
});

describe("webhook_lead_captures — paper isolation and gate", () => {
  it("the manager of org A reads the captures of OWN org (positive control)", () => {
    const own = count(
      MANAGER,
      `select count(*) from public.webhook_lead_captures where organization_id = '${ORG}';`,
    );
    expect(own).toBeGreaterThan(0);
  });

  it("the manager of org A reads ZERO funding from org B", () => {
    const neighbor = count(
      MANAGER,
      `select count(*) from public.webhook_lead_captures where organization_id = '${ORG_B}';`,
    );
    expect(neighbor).toBe(0);
  });

  it("the manager of org A does not reach any row of the entire table other than its own", () => {


    const total = count(MANAGER, `select count(*) from public.webhook_lead_captures;`);
    const own = count(
      MANAGER,
      `select count(*) from public.webhook_lead_captures where organization_id = '${ORG}';`,
    );
    expect(total).toBe(own);
  });

  it("the org's own VIEWER does not read the form — this is what distinguishes this table from the forensic file", () => {
    const ofViewer = count(
      VIEWER,
      `select count(*) from public.webhook_lead_captures where organization_id = '${ORG}';`,
    );
    expect(ofViewer).toBe(0);
  });

  it("the manager of org B reads his (positive control on the other side)", () => {
    const own = count(
      MANAGER_B,
      `select count(*) from public.webhook_lead_captures where organization_id = '${ORG_B}';`,
    );
    expect(own).toBeGreaterThan(0);
  });

  it("no one with a session can WRITE: there is no insert policy", () => {
    sql(`
      set role authenticated;
      select set_config('request.jwt.claims', '{"sub":"${MANAGER}"}', false);
      do $$
      begin
        insert into public.webhook_lead_captures (organization_id, source_name, outcome)
          values ('${ORG}', 'forjada pela sessão', 'criado');
      exception when others then
        null; -- a recusa é o esperado; quem decide é a contagem abaixo
      end
      $$;
    `);



    const forjadas = sql(`
      reset role;
      select count(*) from public.webhook_lead_captures where source_name = 'forjada pela sessão';
    `);
    expect(forjadas.split("\n").pop()).toBe("0");
  });
});
