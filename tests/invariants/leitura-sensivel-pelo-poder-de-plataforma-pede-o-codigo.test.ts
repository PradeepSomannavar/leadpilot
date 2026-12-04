import { beforeAll, describe, expect, it } from "vitest";

import { sql } from "./gov-helpers";

const PLAT = "dddddddd-0762-4000-8000-000000000001";
const PLATWITHOUTFATOR = "dddddddd-0762-4000-8000-000000000002";
const SUPPORT = "dddddddd-0762-4000-8000-000000000003";
const MEMBER = "dddddddd-0762-4000-8000-000000000004";
const FACTOR_PLAT = "dddddddd-0762-4000-8000-0000000000f1";
const FATORMEMBER = "dddddddd-0762-4000-8000-0000000000f4";
const SESSION = "dddddddd-0762-4000-8000-0000000000a1";
const ORG = "dddddddd-0762-4000-8000-0000000000b1";
const CONTACT = "dddddddd-0762-4000-8000-0000000000c1";
const CPF = "39053344705";

type Aal = "aal1" | "aal2";


function decode(user: string, aal: Aal): string | undefined {
  const claims = JSON.stringify({ sub: user, session_id: SESSION, aal, role: "authenticated" });
  return sql(`
    begin;
    set local role authenticated;
    select set_config('request.jwt.claims', '${claims}', true);
    select 'R:' || public.decrypt_cpf('${CONTACT}');
    rollback;
  `)
    .split("\n")
    .find((l) => l.startsWith("R:"))
    ?.slice(2);
}

const REFUSAL = /forbidden_org|forbidden_role/;

beforeAll(() => {
  sql(`
    insert into private.app_secrets (name, value) values ('cpf_key', repeat('k', 44))
      on conflict (name) do update set value = excluded.value;
    insert into auth.users (id, email) values
      ('${PLAT}', 'plataforma-0762@invariant.test'),
      ('${PLATWITHOUTFATOR}', 'plataforma-sem-fator-0762@invariant.test'),
      ('${SUPPORT}', 'suporte-0762@invariant.test'),
      ('${MEMBER}', 'membro-0762@invariant.test')
    on conflict (id) do nothing;
    insert into auth.mfa_factors (id, user_id, status, factor_type) values
      ('${FACTOR_PLAT}', '${PLAT}', 'verified', 'totp'),
      ('${FATORMEMBER}', '${MEMBER}', 'verified', 'totp')
    on conflict (id) do nothing;
    insert into public.platform_admins (user_id, granted_by, scope, mfa_required, reason) values
      ('${PLAT}', '${PLAT}', 'full', false, 'invariante 0762'),
      ('${PLATWITHOUTFATOR}', '${PLATWITHOUTFATOR}', 'full', false, 'invariante 0762'),
      ('${SUPPORT}', '${SUPPORT}', 'support_readonly', false, 'invariante 0762')
    on conflict do nothing;
    insert into public.organizations (id, slug, legal_name, display_name) values
      ('${ORG}', 'cpf-0762', 'Cpf 0762', 'Cpf 0762')
    on conflict (id) do nothing;
    insert into public.user_organizations (user_id, organization_id, role, accepted_at) values
      ('${MEMBER}', '${ORG}', 'manager', now())
    on conflict do nothing;
    insert into public.contacts (id, organization_id, name, cpf_hash, cpf_encrypted)
      values ('${CONTACT}', '${ORG}', 'Com CPF 0762', 'hash-0762', public.encrypt_cpf('${CPF}'))
    on conflict (id) do nothing;
  `);
});

describe("0762 — decrypt_cpf platform branch asks for scope full and session confirmed", () => {
  it("platform admin support_readonly does not decrypt, not even with aal2", () => {
    expect(() => decode(SUPPORT, "aal2")).toThrow(REFUSAL);
  });

  it("full platform admin with aal1 factor and session does not decrypt", () => {
    expect(() => decode(PLAT, "aal1")).toThrow(REFUSAL);
  });

  it("full platform admin with aal2 factor and session decrypts", () => {
    expect(decode(PLAT, "aal2")).toBe(CPF);
  });

  it("full platform admin without registered factor decrypts as before", () => {
    expect(decode(PLATWITHOUTFATOR, "aal1")).toBe(CPF);
  });
});

describe("0762 — contact organization member remains as it was", () => {
  it("manager with factor checked and session aal1 decrypts", () => {
    expect(decode(MEMBER, "aal1")).toBe(CPF);
  });
});
