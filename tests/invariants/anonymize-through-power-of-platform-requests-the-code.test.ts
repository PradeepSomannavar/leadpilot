import { beforeAll, describe, expect, it } from "vitest";

import { sql } from "./gov-helpers";

const PLAT = "dddddddd-0747-4000-8000-000000000001";
const WITHOUTFATOR = "dddddddd-0747-4000-8000-000000000002";
const FACTOR = "dddddddd-0747-4000-8000-0000000000f1";
const SESSION = "dddddddd-0747-4000-8000-0000000000a1";
const OWN = "dddddddd-0747-4000-8000-0000000000b1";
const OTHER = "dddddddd-0747-4000-8000-0000000000b2";
const CONTACTOWN = "dddddddd-0747-4000-8000-0000000000c1";
const CONTACTDEFORA = "dddddddd-0747-4000-8000-0000000000c2";

function anonymize(user: string, contact: string, org: string, aal: "aal1" | "aal2"): string | undefined {
  const claims = JSON.stringify({ sub: user, session_id: SESSION, aal, role: "authenticated" });
  return sql(`
    begin;
    set local role authenticated;
    select set_config('request.jwt.claims', '${claims}', true);
    select 'R:' || (public.fn_lgpd_anonymize_contact('${org}', '${contact}') ->> 'already_anonymized');
    rollback;
  `)
    .split("\n")
    .find((l) => l.startsWith("R:"))
    ?.slice(2);
}

function trust(on: boolean) {
  sql(`
    delete from public.mfa_trusted_devices where user_id = '${PLAT}';
    ${
      on
        ? `insert into public.mfa_trusted_devices (user_id, factor_id, token_hash, session_id, expires_at)
           values ('${PLAT}', '${FACTOR}', md5(random()::text), '${SESSION}', now() + interval '30 days');`
        : ""
    }
  `);
}

beforeAll(() => {
  sql(`
    insert into auth.users (id, email) values
      ('${PLAT}', 'plataforma-0747@example.test'), ('${WITHOUTFATOR}', 'sem-fator-0747@example.test')
    on conflict (id) do nothing;
    insert into auth.mfa_factors (id, user_id, status, factor_type)
      values ('${FACTOR}', '${PLAT}', 'verified', 'totp') on conflict (id) do nothing;
    insert into public.platform_admins (user_id, granted_by, scope, mfa_required, reason) values
      ('${PLAT}', '${PLAT}', 'full', false, 'invariante 0747'),
      ('${WITHOUTFATOR}', '${WITHOUTFATOR}', 'full', false, 'invariante 0747')
    on conflict do nothing;
    insert into public.organizations (id, slug, legal_name, display_name) values
      ('${OWN}', 'propria-0747', 'Própria 0747', 'Própria 0747'),
      ('${OTHER}', 'outra-0747', 'Outra 0747', 'Outra 0747')
    on conflict (id) do nothing;
    insert into public.user_organizations (user_id, organization_id, role, accepted_at)
      values ('${PLAT}', '${OWN}', 'admin', now()) on conflict do nothing;
    insert into public.contacts (id, organization_id, name, display_name) values
      ('${CONTACTOWN}', '${OWN}', 'Contato Próprio', 'Contato Próprio'),
      ('${CONTACTDEFORA}', '${OTHER}', 'Contato de Fora', 'Contato de Fora')
    on conflict (id) do nothing;
  `);
});

describe("0747 — anonymize by platform power asks for the code proven in the session", () => {
  it("CONTROL: without the code and without a trusted device, outside the organization itself, refusal", () => {
    trust(false);
    expect(() => anonymize(PLAT, CONTACTDEFORA, OTHER, "aal1")).toThrow(/contact_anonymize_mfa_required/);
  });

  it("outside the organization itself, the trusted device does not replace the code", () => {
    trust(true);
    expect(() => anonymize(PLAT, CONTACTDEFORA, OTHER, "aal1")).toThrow(/contact_anonymize_mfa_required/);
  });

  it("outside the organization itself, with the code tested in this session, anonymizes", () => {
    trust(true);
    expect(anonymize(PLAT, CONTACTDEFORA, OTHER, "aal2")).toBe("false");
  });

  it("in the organization where it is admin, the trusted device session anonymizes", () => {
    trust(true);
    expect(anonymize(PLAT, CONTACTOWN, OWN, "aal1")).toBe("false");
  });

  it("without a registered factor (optional verification), outside the organization itself, nothing changes", () => {
    expect(anonymize(WITHOUTFATOR, CONTACTDEFORA, OTHER, "aal1")).toBe("false");
  });
});
