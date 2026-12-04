import { describe, expect, it } from "vitest";

import { TAMANHO_MAXIMO_DO_SOM, TIPOS_DE_AUDIO_ACEITOS } from "@/lib/notifications/sons-da-org";

import { lastLine, sql } from "./gov-helpers";

describe("org-sounds — the bucket that sounds represent", () => {
  it("there is PRIVATE, with the ceiling and types of the lib", () => {
    const row = lastLine(
      sql(`select public::text || '|' || file_size_limit::text || '|' ||
                  coalesce(array_to_string(allowed_mime_types, ','), 'NULO')
             from storage.buckets where id = 'org-sounds';`),
    );
    expect(row).toBe(`false|${TAMANHO_MAXIMO_DO_SOM}|${TIPOS_DE_AUDIO_ACEITOS.join(",")}`);
  });

  it("NO storage.objects policy names the bucket", () => {
    const policies = lastLine(
      sql(`select coalesce(string_agg(policyname, ',' order by policyname), 'NENHUMA')
             from pg_policies
            where schemaname = 'storage' and tablename = 'objects'
              and (coalesce(qual, '') || coalesce(with_check, '')) like '%org-sounds%';`),
    );
    expect(policies).toBe("NENHUMA");
  });
});
