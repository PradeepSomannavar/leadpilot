import { beforeAll, describe, expect, it } from "vitest";

import { sql } from "./gov-helpers";

const PLAT = "dddddddd-0757-4000-8000-000000000001";
const PLAT_WITHOUT_FACTOR = "dddddddd-0757-4000-8000-000000000002";
const MEMBER = "dddddddd-0757-4000-8000-000000000003";
const FACTOR_PLAT = "dddddddd-0757-4000-8000-0000000000f1";
const FACTOR_MEMBER = "dddddddd-0757-4000-8000-0000000000f3";
const SESSION = "dddddddd-0757-4000-8000-0000000000a1";
const OWN = "dddddddd-0757-4000-8000-0000000000b1";
const OTHER = "dddddddd-0757-4000-8000-0000000000b2";

type Aal = "aal1" | "aal2";

function how(user: string, aal: Aal, body: string): string | undefined {
  const claims = JSON.stringify({ sub: user, session_id: SESSION, aal, role: "authenticated" });
  return sql(`
    begin;
    set local role authenticated;
    select set_config('request.jwt.claims', '${claims}', true);
    ${body}
    rollback;
  `)
    .split("\n")
    .find((l) => l.startsWith("R:"))
    ?.slice(2);
}


const filiar = (user: string, aal: Aal, org: string) =>
  how(
    user,
    aal,
    `insert into public.user_organizations (user_id, organization_id, role, accepted_at)
       values ('${user}', '${org}', 'admin', now());
     select 'R:ok';`,
  );


const rename = (user: string, aal: Aal, org: string) =>
  how(
    user,
    aal,
    `with u as (update public.organizations set display_name = 'Renomeada 0757' where id = '${org}' returning 1)
     select 'R:' || count(*) from u;`,
  );


const createContact = (user: string, aal: Aal, org: string) =>
  how(
    user,
    aal,
    `insert into public.contacts (organization_id, name, display_name) values ('${org}', 'Contato 0757', 'Contato 0757');
     select 'R:ok';`,
  );

function trust(on: boolean) {
  sql(`
    delete from public.mfa_trusted_devices where user_id = '${PLAT}';
    ${
      on
        ? `insert into public.mfa_trusted_devices (user_id, factor_id, token_hash, session_id, expires_at)
           values ('${PLAT}', '${FACTOR_PLAT}', md5(random()::text), '${SESSION}', now() + interval '30 days');`
        : ""
    }
  `);
}

const RLS = /row-level security/;

beforeAll(() => {
  sql(`
    insert into auth.users (id, email) values
      ('${PLAT}', 'plataforma-0757@example.test'),
      ('${PLAT_WITHOUT_FACTOR}', 'plataforma-sem-fator-0757@example.test'),
      ('${MEMBER}', 'membro-0757@example.test')
    on conflict (id) do nothing;
    insert into auth.mfa_factors (id, user_id, status, factor_type) values
      ('${FACTOR_PLAT}', '${PLAT}', 'verified', 'totp'),
      ('${FACTOR_MEMBER}', '${MEMBER}', 'verified', 'totp')
    on conflict (id) do nothing;
    insert into public.platform_admins (user_id, granted_by, scope, mfa_required, reason) values
      ('${PLAT}', '${PLAT}', 'full', false, 'invariante 0757'),
      ('${PLAT_WITHOUT_FACTOR}', '${PLAT_WITHOUT_FACTOR}', 'full', false, 'invariante 0757')
    on conflict do nothing;
    insert into public.organizations (id, slug, legal_name, display_name) values
      ('${OWN}', 'propria-0757', 'Própria 0757', 'Própria 0757'),
      ('${OTHER}', 'outra-0757', 'Outra 0757', 'Outra 0757')
    on conflict (id) do nothing;
    insert into public.user_organizations (user_id, organization_id, role, accepted_at) values
      ('${PLAT}', '${OWN}', 'admin', now()),
      ('${MEMBER}', '${OWN}', 'admin', now())
    on conflict do nothing;
  `);
});

describe("0757 — with factor and without the code in this session, the platform branch is not valid", () => {
  it("user_orgs_insert", () => {
    trust(false);
    expect(() => filiar(PLAT, "aal1", OTHER)).toThrow(RLS);
  });

  it("orgs_write_platform_admin", () => {
    expect(rename(PLAT, "aal1", OTHER)).toBe("0");
  });

  it("tenant_isolation_contacts_write", () => {
    expect(() => createContact(PLAT, "aal1", OTHER)).toThrow(RLS);
  });

  it("trusted device does not replace code in platform branch", () => {
    trust(true);
    try {
      expect(() => filiar(PLAT, "aal1", OTHER)).toThrow(RLS);
      expect(rename(PLAT, "aal1", OTHER)).toBe("0");
      expect(() => createContact(PLAT, "aal1", OTHER)).toThrow(RLS);
    } finally {
      trust(false);
    }
  });
});

describe("0757 — with the code tested in this session, the platform branch is worth", () => {
  it("user_orgs_insert", () => {
    expect(filiar(PLAT, "aal2", OTHER)).toBe("ok");
  });

  it("orgs_write_platform_admin", () => {
    expect(rename(PLAT, "aal2", OTHER)).toBe("1");
  });

  it("tenant_isolation_contacts_write", () => {
    expect(createContact(PLAT, "aal2", OTHER)).toBe("ok");
  });
});

describe("0757 — what doesn’t change", () => {
  it("platform admin WITHOUT registered factor (optional verification) writes as before", () => {
    expect(filiar(PLAT_WITHOUT_FACTOR, "aal1", OTHER)).toBe("ok");
    expect(rename(PLAT_WITHOUT_FACTOR, "aal1", OTHER)).toBe("1");
    expect(createContact(PLAT_WITHOUT_FACTOR, "aal1", OTHER)).toBe("ok");
  });

  it("platform admin WITH factor keeps writing for the role in its own organization", () => {
    expect(createContact(PLAT, "aal1", OWN)).toBe("ok");
  });

  it("common member with factor writes in own organization as before", () => {
    expect(createContact(MEMBER, "aal1", OWN)).toBe("ok");
    expect(createContact(MEMBER, "aal2", OWN)).toBe("ok");
  });

  it("CONTROL: a common member does not write in another organization, with or without the code", () => {
    for (const aal of ["aal1", "aal2"] as const) {
      expect(() => filiar(MEMBER, aal, OTHER)).toThrow(RLS);
      expect(rename(MEMBER, aal, OTHER)).toBe("0");
      expect(() => createContact(MEMBER, aal, OTHER)).toThrow(RLS);
    }
  });
});
