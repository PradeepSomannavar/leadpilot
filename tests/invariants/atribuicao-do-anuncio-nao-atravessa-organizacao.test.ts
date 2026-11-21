import { beforeAll, describe, expect, it } from "vitest";

import { GOV_CONTACT_1, GOV_CONTACT_2, GOV_ORG, lastLine, seedGov, sql } from "./gov-helpers";

/** Organização de OUTRA barba — o tenant de quem tenta escrever no contato alheio. */
const ORG_VIZINHA = "cccccccc-9999-4000-8000-000000000001";

/** O carimbo do anúncio no contato, ou AUSENTE. */
function marcador(contato: string): string {
  return lastLine(
    sql(
      `select coalesce(source_metadata->>'ad_platform', 'AUSENTE') from public.contacts where id = '${contato}';`,
    ),
  );
}

/** Chama a função como `service_role` (o único papel que pode executá-la). */
function comoServiceRole(org: string, contato: string): string {
  return sql(`
    set role service_role;
    select public.fn_estampar_atribuicao_de_anuncio(
      '${org}', '${contato}', 'meta_ads', '{"ad_platform":"meta_ads","ad_id":"120210000000000"}'::jsonb
    );
  `);
}

beforeAll(() => {
  seedGov();
  sql(`
    insert into public.organizations (id, slug, legal_name, display_name)
      values ('${ORG_VIZINHA}', 'gov-inv-vizinha', 'Gov Invariant Vizinha', 'Gov Vizinha')
      on conflict do nothing;
  `);
  sql(`
    update public.contacts
       set source = 'manual',
           source_metadata = coalesce(source_metadata, '{}'::jsonb) - 'ad_platform'
     where id in ('${GOV_CONTACT_1}', '${GOV_CONTACT_2}');
  `);
});

describe("atribuição de anúncio não atravessa a organização", () => {
  it("sonda de catálogo: só a assinatura de quatro argumentos existe", () => {
    const assinaturas = lastLine(
      sql(`
        select count(*)
          from pg_proc p
          join pg_namespace n on n.oid = p.pronamespace
         where n.nspname = 'public'
           and p.proname = 'fn_estampar_atribuicao_de_anuncio';
      `),
    );
    expect(assinaturas).toBe("1");
  });

  it("CONTROLE POSITIVO: service_role estampa na PRÓPRIA organização", () => {
    comoServiceRole(GOV_ORG, GOV_CONTACT_2);
    expect(marcador(GOV_CONTACT_2)).toBe("meta_ads");
  });

  it("service_role com a organização ERRADA não escreve no contato da outra organização", () => {
    comoServiceRole(ORG_VIZINHA, GOV_CONTACT_1);
    expect(marcador(GOV_CONTACT_1)).toBe("AUSENTE");
  });

  it("o privilégio segue fechado: só service_role executa a assinatura nova", () => {
    const linha = lastLine(
      sql(`
        select has_function_privilege('service_role', 'public.fn_estampar_atribuicao_de_anuncio(uuid, uuid, text, jsonb)', 'EXECUTE')
          || ',' ||
             has_function_privilege('anon', 'public.fn_estampar_atribuicao_de_anuncio(uuid, uuid, text, jsonb)', 'EXECUTE')
          || ',' ||
             has_function_privilege('authenticated', 'public.fn_estampar_atribuicao_de_anuncio(uuid, uuid, text, jsonb)', 'EXECUTE');
      `),
    );
    // `boolean || text` escreve o booleano por extenso (`true`), não a forma curta do psql (`t`).
    expect(linha).toBe("true,false,false");
  });
});
