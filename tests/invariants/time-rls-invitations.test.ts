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
      "exec",
      "-i",
      containerName,
      "psql",
      "-U",
      "postgres",
      "-d",
      "postgres",
      "-v",
      "ON_ERROR_STOP=1",
      "-tA",
      "-f",
      "-",
    ],
    { input: script, encoding: "utf8" },
  ).trim();
}

function count(userId: string, countQuery: string): number {
  const out = sql(`
    set role authenticated;
    select set_config('request.jwt.claims', '{"sub":"${userId}"}', false);
    ${countQuery}
  `);
  const last = out.split("\n").pop();
  if (last === undefined || !/^\d+$/.test(last)) {
    throw new Error(`saída inesperada do psql: ${out}`);
  }
  return Number(last);
}

const ORG = "d1d1d1d1-0000-4000-8000-00000000000a";
const ORG_B = "d1d1d1d1-0000-4000-8000-00000000000b";
const ADMIN = "d1d1d1d1-1111-4000-8000-00000000000a";
const MANAGER = "d1d1d1d1-1111-4000-8000-00000000000c";
const AGENT = "d1d1d1d1-1111-4000-8000-00000000000d";
const VIEWER = "d1d1d1d1-1111-4000-8000-00000000000e";
const ADMIN_B = "d1d1d1d1-1111-4000-8000-00000000000b";

beforeAll(() => {
  sql(`
    insert into auth.users (id, email) values
      ('${ADMIN}',   'convites-admin-a@invariant.test'),
      ('${MANAGER}', 'convites-mgr-a@invariant.test'),
      ('${AGENT}',   'convites-agent-a@invariant.test'),
      ('${VIEWER}',  'convites-viewer-a@invariant.test'),
      ('${ADMIN_B}',   'convites-admin-b@invariant.test')
      on conflict (id) do nothing;

    insert into public.organizations (id, slug, legal_name, display_name) values
      ('${ORG}', 'convites-inv-a', 'Convites Invariant A', 'Convites A'),
      ('${ORG_B}', 'convites-inv-b', 'Convites Invariant B', 'Convites B')
      on conflict (id) do nothing;

    insert into public.user_organizations (user_id, organization_id, role, accepted_at) values
      ('${ADMIN}',   '${ORG}', 'admin',   now()),
      ('${MANAGER}', '${ORG}', 'manager', now()),
      ('${AGENT}',   '${ORG}', 'agent',   now()),
      ('${VIEWER}',  '${ORG}', 'viewer',  now()),
      ('${ADMIN_B}',   '${ORG_B}', 'admin',   now())
      on conflict do nothing;

    insert into public.team_invites (organization_id, email, role, invited_by, expires_at)
    select v.org, 'convidado-' || v.org::text || '@invariant.test', 'agent', null,
           now() + interval '24 hours'
      from (values ('${ORG}'::uuid), ('${ORG_B}'::uuid)) as v(org)
     where not exists (
       select 1 from public.team_invites t where t.organization_id = v.org
     );
  `);
});

describe("team_invites — insulation and paper gate", () => {
  it("the manager of org A reads invitations from org OWN (positive control)", () => {
    expect(
      count(
        MANAGER,
        `select count(*) from public.team_invites where organization_id = '${ORG}';`,
      ),
    ).toBeGreaterThan(0);
  });

  it("the manager of org A reads ZERO invitations from org B", () => {
    expect(
      count(
        MANAGER,
        `select count(*) from public.team_invites where organization_id = '${ORG_B}';`,
      ),
    ).toBe(0);
  });

  it("without an organization filter, the total that A sees is exactly that of A", () => {
    const total = count(MANAGER, `select count(*) from public.team_invites;`);
    const own = count(
      MANAGER,
      `select count(*) from public.team_invites where organization_id = '${ORG}';`,
    );
    expect(total).toBe(own);
  });

  it("the org's own AGENT reads ZERO — team_invites_select requires manager+", () => {
    expect(
      count(
        AGENT,
        `select count(*) from public.team_invites where organization_id = '${ORG}';`,
      ),
    ).toBe(0);
  });

  it("the org's own VIEWER reads ZERO", () => {
    expect(
      count(
        VIEWER,
        `select count(*) from public.team_invites where organization_id = '${ORG}';`,
      ),
    ).toBe(0);
  });

  it("the admin of org B reads his (positive control on the other side)", () => {
    expect(
      count(
        ADMIN_B,
        `select count(*) from public.team_invites where organization_id = '${ORG_B}';`,
      ),
    ).toBeGreaterThan(0);
  });

  describe("single pending index (one line per email and organization)", () => {
    const EMAIL = "duplicado@invariant.test";

    it("two PENDING invites to the same email in the same org are declined", () => {


      expect(() =>
        sql(`
          insert into public.team_invites (organization_id, email, role, expires_at)
          values ('${ORG}', '${EMAIL}', 'agent',   now() + interval '24 hours'),
                 ('${ORG}', 'DUPLICADO@invariant.test', 'manager', now() + interval '24 hours');
        `),
      ).toThrow();


      const stored = sql(`
        select count(*) from public.team_invites
         where organization_id = '${ORG}' and lower(email) = '${EMAIL}';
      `);
      expect(stored.split("\n").pop()).toBe("0");
    });

    it("the SAME email in ANOTHER organization is allowed — index is by org", () => {
      sql(`
        insert into public.team_invites (organization_id, email, role, expires_at)
        values ('${ORG_B}', '${EMAIL}', 'agent', now() + interval '24 hours');
      `);
      const stored = sql(`
        select count(*) from public.team_invites
         where organization_id = '${ORG_B}' and lower(email) = '${EMAIL}';
      `);
      expect(Number(stored.split("\n").pop())).toBe(1);
    });
  });

  it("MANAGER cannot revoke — writing requires admin", () => {
    sql(`
      set role authenticated;
      select set_config('request.jwt.claims', '{"sub":"${MANAGER}"}', false);
      do $$
      begin
        update public.team_invites set revoked_at = now()
         where organization_id = '${ORG}';
      exception when others then null;
      end
      $$;
    `);
    const revoked = sql(`
      reset role;
      select count(*) from public.team_invites
       where organization_id = '${ORG}' and revoked_at is not null;
    `);
    expect(revoked.split("\n").pop()).toBe("0");
  });

  it("the ADMIN can revoke the invitation from the organization itself", () => {
    sql(`
      set role authenticated;
      select set_config('request.jwt.claims', '{"sub":"${ADMIN}"}', false);
      update public.team_invites set revoked_at = now(), revoked_by = '${ADMIN}'
       where organization_id = '${ORG}';
    `);
    const revoked = sql(`
      reset role;
      select count(*) from public.team_invites
       where organization_id = '${ORG}' and revoked_at is not null;
    `);
    expect(Number(revoked.split("\n").pop())).toBeGreaterThan(0);
  });

  it("the ADMIN of org A does not revoke anything from org B", () => {
    sql(`
      set role authenticated;
      select set_config('request.jwt.claims', '{"sub":"${ADMIN}"}', false);
      do $$
      begin
        update public.team_invites set revoked_at = now()
         where organization_id = '${ORG_B}';
      exception when others then null;
      end
      $$;
    `);
    const revoked = sql(`
      reset role;
      select count(*) from public.team_invites
       where organization_id = '${ORG_B}' and revoked_at is not null;
    `);
    expect(revoked.split("\n").pop()).toBe("0");
  });
});
