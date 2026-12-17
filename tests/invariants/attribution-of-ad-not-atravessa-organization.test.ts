import { beforeAll, describe, expect, it } from "vitest";

import { GOV_CONTACT_1, GOV_CONTACT_2, GOV_ORG, lastLine, seedGov, sql } from "./gov-helpers";


const ORGNEIGHBOR = "cccccccc-9999-4000-8000-000000000001";


function marker(contact: string): string {
  return lastLine(
    sql(
      `select coalesce(source_metadata->>'ad_platform', 'AUSENTE') from public.contacts where id = '${contact}';`,
    ),
  );
}


function serviceRole(org: string, contact: string): string {
  return sql(`
    set role service_role;
    select public.fn_estampar_atribuicao_de_anuncio(
      '${org}', '${contact}', 'meta_ads', '{"ad_platform":"meta_ads","ad_id":"120210000000000"}'::jsonb
    );
  `);
}

beforeAll(() => {
  seedGov();
  sql(`
    insert into public.organizations (id, slug, legal_name, display_name)
      values ('${ORGNEIGHBOR}', 'gov-inv-vizinha', 'Gov Invariant Vizinha', 'Gov Vizinha')
      on conflict do nothing;
  `);
  sql(`
    update public.contacts
       set source = 'manual',
           source_metadata = coalesce(source_metadata, '{}'::jsonb) - 'ad_platform'
     where id in ('${GOV_CONTACT_1}', '${GOV_CONTACT_2}');
  `);
});

describe("Ad attribution does not cross the organization", () => {
  it("catalog probe: only four-argument signature exists", () => {
    const signatures = lastLine(
      sql(`
        select count(*)
          from pg_proc p
          join pg_namespace n on n.oid = p.pronamespace
         where n.nspname = 'public'
           and p.proname = 'fn_estampar_atribuicao_de_anuncio';
      `),
    );
    expect(signatures).toBe("1");
  });

  it("POSITIVE CONTROL: service_role stamps on OWN organization", () => {
    serviceRole(GOV_ORG, GOV_CONTACT_2);
    expect(marker(GOV_CONTACT_2)).toBe("meta_ads");
  });

  it("service_role with the WRONG organization does not write to the other organization's contact", () => {
    serviceRole(ORGNEIGHBOR, GOV_CONTACT_1);
    expect(marker(GOV_CONTACT_1)).toBe("AUSENTE");
  });

  it("the privilege remains closed: only service_role executes the new signature", () => {
    const row = lastLine(
      sql(`
        select has_function_privilege('service_role', 'public.fn_estampar_atribuicao_de_anuncio(uuid, uuid, text, jsonb)', 'EXECUTE')
          || ',' ||
             has_function_privilege('anon', 'public.fn_estampar_atribuicao_de_anuncio(uuid, uuid, text, jsonb)', 'EXECUTE')
          || ',' ||
             has_function_privilege('authenticated', 'public.fn_estampar_atribuicao_de_anuncio(uuid, uuid, text, jsonb)', 'EXECUTE');
      `),
    );

    expect(row).toBe("true,false,false");
  });
});
