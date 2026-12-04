import { describe, expect, it } from "vitest";

import { MAXIMO_DE_FOTOS, TAMANHO_MAXIMO_DA_FOTO } from "@/lib/catalogo/fotos";

import { lastLine, sql } from "./gov-helpers";

const ORG = "f0700390-0000-4000-8000-000000000001";

describe("catalog-photos — the bucket that the product assumes", () => {
  it("there is PRIVATE, with the ceiling and types of lib/catalogo/fotos.ts", () => {
    const row = lastLine(
      sql(`select public::text || '|' || file_size_limit::text || '|' ||
                  coalesce(array_to_string(allowed_mime_types, ','), 'NULO')
             from storage.buckets where id = 'catalog-photos';`),
    );
    expect(row).toBe(`false|${TAMANHO_MAXIMO_DA_FOTO}|image/jpeg,image/png`);
  });

  it("NO storage.objects policy names the bucket — only the service_role reads and writes", () => {
    const policies = lastLine(
      sql(`select coalesce(string_agg(policyname, ',' order by policyname), 'NENHUMA')
             from pg_policies
            where schemaname = 'storage' and tablename = 'objects'
              and (coalesce(qual, '') || coalesce(with_check, '')) like '%catalog-photos%';`),
    );
    expect(policies).toBe("NENHUMA");
  });
});

describe("catalog_products.fotos — at most what the screen lets you put", () => {
  it(`accepts ${MAXIMO_DE_FOTOS} and refuses ${MAXIMO_DE_FOTOS + 1}`, () => {
    const paths = (n: number) =>
      `array[${Array.from({ length: n }, (_, i) => `'${ORG}/x/${i}.jpg'`).join(",")}]::text[]`;
    const result = lastLine(
      sql(`
        insert into public.organizations (id, slug, legal_name, display_name)
          values ('${ORG}', 'fotos-0390', 'Fotos 0390', 'Fotos 0390') on conflict (id) do nothing;
        delete from public.catalog_products where organization_id = '${ORG}';
        insert into public.catalog_products (organization_id, codigo, nome, preco_cents, fotos)
          values ('${ORG}', 'CINCO', 'Cinco fotos', 100, ${paths(MAXIMO_DE_FOTOS)});
        do $$ begin
          insert into public.catalog_products (organization_id, codigo, nome, preco_cents, fotos)
            values ('${ORG}', 'SEIS', 'Seis fotos', 100, ${paths(MAXIMO_DE_FOTOS + 1)});
        exception when check_violation then null;
        end $$;
        select string_agg(codigo, ',' order by codigo) from public.catalog_products
         where organization_id = '${ORG}';`),
    );
    expect(result).toBe("CINCO");
  });

  it("product that already existed is born with an empty list, not null", () => {
    const row = lastLine(
      sql(`select column_default || '|' || is_nullable from information_schema.columns
            where table_schema = 'public' and table_name = 'catalog_products' and column_name = 'fotos';`),
    );
    expect(row).toBe("'{}'::text[]|NO");
  });
});
