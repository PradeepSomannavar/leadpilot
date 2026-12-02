import { beforeAll, describe, expect, it } from "vitest";

import { motivoDoErro, sql } from "./psql-transporte";

const ORG = "05910000-0000-4000-8000-000000000001";
const OTHER_ORG = "05910000-0000-4000-8000-000000000002";
const MANAGER = "05910000-5555-4000-8000-000000000001";
const ESPECTADOR = "05910000-5555-4000-8000-000000000002";
const STRANGE = "05910000-5555-4000-8000-000000000003";
const CONTACT = "05910000-3333-4000-8000-000000000001";
const CPF = "52998224725";

function last(output: string): string {
  return (output.trim().split("\n").at(-1) ?? "").trim();
}

function userLocal(user: string, query: string): string {
  return sql(`set role authenticated;
    select set_config('request.jwt.claims', '{"sub":"${user}","role":"authenticated"}', false);
    ${query}`);
}

function errorOf(fn: () => unknown): string {
  try {
    fn();
  } catch (err) {
    return motivoDoErro(err);
  }
  return "";
}

beforeAll(() => {
  sql(`
    insert into auth.users (id, email) values
      ('${MANAGER}', 'cpf-0597-gerente@invariant.test'),
      ('${ESPECTADOR}', 'cpf-0597-viewer@invariant.test'),
      ('${STRANGE}', 'cpf-0597-estranho@invariant.test')
      on conflict do nothing;
    insert into public.organizations (id, slug, legal_name, display_name) values
      ('${ORG}', 'cpf-0597', 'Cpf 0597', 'Cpf 0597'),
      ('${OTHER_ORG}', 'cpf-0597-b', 'Cpf 0597 B', 'Cpf 0597 B')
      on conflict do nothing;
    insert into public.user_organizations (user_id, organization_id, role, accepted_at) values
      ('${MANAGER}', '${ORG}', 'manager', now()),
      ('${ESPECTADOR}', '${ORG}', 'viewer', now()),
      ('${STRANGE}', '${OTHER_ORG}', 'admin', now())
      on conflict do nothing;
  `);
});

describe("the CPF cipher exists and runs (#2522)", () => {
  it("encrypt_cpf and decrypt_cpf exist in the schema", () => {
    expect(last(sql(`select to_regprocedure('public.encrypt_cpf(text)') is not null
      and to_regprocedure('public.decrypt_cpf(uuid)') is not null;`))).toBe("t");
  });

  it("the line with ONLY cpf_hash is rejected by CHECK — the defect that the issue reports", () => {
    const error = errorOf(() => sql(`insert into public.contacts (organization_id, name, cpf_hash)
      values ('${ORG}', 'So hash', 'abc');`));
    expect(error).toContain("contacts_cpf_consistency");
  });

  it("without seeded key, encrypt_cpf refuses with known message", () => {
    sql(`delete from private.app_secrets where name = 'cpf_key';`);
    expect(errorOf(() => sql(`select public.encrypt_cpf('${CPF}');`))).toContain("CPF_ENCRYPTION_KEY ausente");
  });

  it("with the key, the line is born with both fields and the manager reads the SAME CPF, with audit", () => {
    sql(`insert into private.app_secrets (name, value) values ('cpf_key', repeat('k', 44))
           on conflict (name) do update set value = excluded.value;
         insert into public.contacts (id, organization_id, name, cpf_hash, cpf_encrypted)
           values ('${CONTACT}', '${ORG}', 'Com CPF', 'hash-0597', public.encrypt_cpf('${CPF}'))
           on conflict (id) do nothing;`);
    expect(last(userLocal(MANAGER, `select public.decrypt_cpf('${CONTACT}');`))).toBe(CPF);
    expect(last(sql(`select count(*) from public.api_audit_log
      where action = 'contact.cpf_decrypted' and resource_id = '${CONTACT}'
        and actor_user_id = '${MANAGER}';`))).toBe("1");
  });

  it("member of ANOTHER organization does not decipher", () => {
    expect(errorOf(() => userLocal(STRANGE, `select public.decrypt_cpf('${CONTACT}');`)))
      .toContain("forbidden");
  });

  it("viewer from the SAME organization does not decrypt — getContactHandler's ruler is manager+", () => {
    const error = errorOf(() => userLocal(ESPECTADOR, `select public.decrypt_cpf('${CONTACT}');`));
    expect(error, "o viewer decifrou o CPF").toContain("forbidden");
  });
});
