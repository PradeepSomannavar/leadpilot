import { beforeAll, describe, expect, it } from "vitest";

import { motivoDoErro, sql } from "./psql-transporte";

const U = "93140000-0000-4000-8000";
const u = (n: number) => `${U}-${String(n).padStart(12, "0")}`;

const ORG = u(1);
const ORG_B = u(2);
const ANA = u(11);
const BIA = u(12);
const CAIO = u(13);
const DORA = u(14);
const OUT = u(15);

function call(org: string, ids: string[]): string {
  const list = ids.map((id) => `'${id}'::uuid`).join(", ");
  return `select user_id::text || '|' || coalesce(full_name, '∅') || '|' || coalesce(email, '∅')
            from public.fn_nomes_dos_membros('${org}'::uuid, array[${list}]::uuid[])
           order by user_id`;
}

function rows(script: string): string[] {
  return sql(script)
    .split("\n")
    .filter((row) => row !== "" && row !== "SET");
}

function comoservidor(script: string): string {
  return rows(`set role service_role;\n${script}`).join("\n");
}


function denied(script: string): string {
  try {
    sql(`\\set VERBOSITY verbose\n${script}`);
    return "";
  } catch (err) {
    return motivoDoErro(err);
  }
}

beforeAll(() => {
  sql(`
    insert into public.organizations (id, slug, legal_name, display_name)
      values ('${ORG}', 'inv-9314-a', 'Inv 9314 A', 'Inv 9314 A'),
             ('${ORG_B}', 'inv-9314-b', 'Inv 9314 B', 'Inv 9314 B')
      on conflict (id) do nothing;

    insert into auth.users (id, email, raw_user_meta_data) values
      ('${ANA}',  'ana@invariant.test',  '{"full_name":"Ana Souza"}'::jsonb),
      ('${BIA}',  'bia@invariant.test',  '{"full_name":"Bia Lima"}'::jsonb),
      ('${CAIO}', 'caio@invariant.test', '{"full_name":"Caio Reis"}'::jsonb),
      ('${DORA}', 'dora@invariant.test', '{}'::jsonb),
      ('${OUT}', 'fora@invariant.test', '{"full_name":"Fora da Equipe"}'::jsonb)
      on conflict (id) do nothing;

    insert into public.user_organizations (user_id, organization_id, role, accepted_at, revoked_at) values
      ('${ANA}',  '${ORG}', 'agent',   now(), null),
      ('${BIA}',  '${ORG}', 'agent',   now() - interval '90 days', now() - interval '10 days'),
      ('${CAIO}', '${ORG_B}', 'manager', now(), null),
      ('${DORA}', '${ORG}', 'agent',   now(), null)
      on conflict do nothing;
  `);
});

describe("fn_nomes_dos_members — the link rule, in the bank", () => {
  it("active and disconnected members gain names; without full_name it is null; other org and loose id don't come", () => {
    const rows = comoservidor(call(ORG, [ANA, BIA, DORA, CAIO, OUT]));

    expect(rows.split("\n")).toEqual([
      `${ANA}|Ana Souza|ana@invariant.test`,
      `${BIA}|Bia Lima|bia@invariant.test`,
      `${DORA}|∅|dora@invariant.test`,
    ]);
  });

  it("the organization is that of the argument: the same id, requested by the other org, only returns to those who belong to it", () => {
    expect(comoservidor(call(ORG_B, [ANA, BIA, CAIO, DORA])).split("\n")).toEqual([
      `${CAIO}|Caio Reis|caio@invariant.test`,
    ]);
  });

  it("id repeated in the list does not duplicate a line", () => {
    const rows = comoservidor(call(ORG, [ANA, ANA, ANA]));
    expect(rows.split("\n")).toEqual([`${ANA}|Ana Souza|ana@invariant.test`]);
  });

  it("empty list and null list return zero lines", () => {
    expect(
      comoservidor(`select count(*) from public.fn_nomes_dos_membros('${ORG}'::uuid, '{}'::uuid[])`),
    ).toBe("0");
    expect(
      comoservidor(`select count(*) from public.fn_nomes_dos_membros('${ORG}'::uuid, null)`),
    ).toBe("0");
  });

  it("returns ONLY the expected columns (user_id, full_name, email)", () => {
    expect(
      comoservidor(`select pg_get_function_result('public.fn_nomes_dos_membros(uuid,uuid[])'::regprocedure)`),
    ).toBe("TABLE(user_id uuid, full_name text, email text)");
  });

  it("is stable, security definer and with fixed search_path", () => {
    const shape = comoservidor(`
      select p.provolatile::text || '|' || p.prosecdef::text || '|' || coalesce(array_to_string(p.proconfig, ','), '∅')
        from pg_proc p
       where p.oid = 'public.fn_nomes_dos_membros(uuid,uuid[])'::regprocedure
    `);
    expect(shape).toBe("s|true|search_path=public");
  });
});

describe("fn_nomes_dos_members — who can execute", () => {
  const target = "public.fn_nomes_dos_membros(uuid,uuid[])";

  it("service_role has EXECUTE; anon and authenticated NOT", () => {
    expect(sql(`select has_function_privilege('service_role', '${target}', 'execute')::text`)).toBe("true");
    expect(sql(`select has_function_privilege('anon', '${target}', 'execute')::text`)).toBe("false");
    expect(sql(`select has_function_privilege('authenticated', '${target}', 'execute')::text`)).toBe("false");
  });

  it("the user session (authenticated) is BARBED in execution, not only in grant", () => {
    const error = denied(`set role authenticated;\nselect * from public.fn_nomes_dos_membros('${ORG}'::uuid, array['${ANA}'::uuid]);`);
    expect(error).toContain("42501");
  });

  it("anon is BEARDED during execution", () => {
    const error = denied(`set role anon;\nselect * from public.fn_nomes_dos_membros('${ORG}'::uuid, array['${ANA}'::uuid]);`);
    expect(error).toContain("42501");
  });
});
