import { describe, expect, it } from "vitest";

import { sql } from "./gov-helpers";

const ORG = "26560000-6666-4000-8000-000000000001";
const TARGET = "26560000-5555-4000-8000-000000000001";
const WITHOUT = "26560001-5555-4000-8000-000000000002";
const VIZ = "26560000-5555-4000-8000-000000000003";

function labelOf(contact: string): string {
  return sql(`select name from public.contacts where id = '${contact}';`).trim();
}


const P_FULL = "26560000-3333-4000-8000-000000000001";
const P_NULL = "26560000-3333-4000-8000-000000000004";
const S_FULL = "26560001-3333-4000-8000-000000000002";
const S_NULL = "26560001-3333-4000-8000-000000000005";
const P_VIZ = "26560000-3333-4000-8000-000000000003";


function row(id: string): string {
  return sql(`
    select concat_ws('|', coalesce(motivo, 'NULL'), coalesce(nota, 'NULL'))
      from public.sonda_rotulo_lgpd where id = '${id}';
  `);
}

describe("section label does not invent given where column was null", () => {
  it("a line with a null column CONTINUES null, and the filled one becomes the label", () => {
    sql(`
      insert into public.organizations (id, slug, legal_name, display_name)
        values ('${ORG}', 'rotulo-2656', 'Rotulo 2656', 'Rotulo 2656') on conflict (id) do nothing;
      insert into public.contacts (id, organization_id, name) values
        ('${TARGET}', '${ORG}', 'Ana Alvo'),
        ('${WITHOUT}',  '${ORG}', 'Bia Sem Motivo'),
        ('${VIZ}',  '${ORG}', 'Caio Vizinho')
        on conflict (id) do nothing;

      -- A tabela de MENTIRA do arquivo: texto livre sobre a pessoa, como faria um módulo real.
      create table if not exists public.sonda_rotulo_lgpd (
        id uuid primary key default gen_random_uuid(),
        organization_id uuid not null references public.organizations(id) on delete cascade,
        contact_id uuid references public.contacts(id) on delete cascade,
        motivo text,
        nota text
      );
      insert into public.sonda_rotulo_lgpd (id, organization_id, contact_id, motivo, nota)
      values
        ('${P_FULL}', '${ORG}', '${TARGET}', 'Ana desistiu da proposta', 'ligou e pediu retorno'),
        ('${P_NULL}',  '${ORG}', '${TARGET}', null,                      null),
        ('${S_FULL}', '${ORG}', '${WITHOUT}',  'Bia nao quis mais',       null),
        ('${S_NULL}',  '${ORG}', '${WITHOUT}',  null,                      null),
        ('${P_VIZ}',   '${ORG}', '${VIZ}',  'motivo da vizinha',       'nota da vizinha');

      -- A seção, declarada como a migration do módulo faria: 'motivo' ganha rótulo, 'nota' vira nulo.
      insert into public.modulo_secoes_lgpd (modulo, tabela, ligacao, colunas, colunas_rotulo)
      values ('sonda_rotulo', 'sonda_rotulo_lgpd',
              'organization_id = $1 and contact_id = $2',
              '{nota}'::text[], '{motivo}'::text[]);
    `);


    expect(row(P_FULL)).toBe("Ana desistiu da proposta|ligou e pediu retorno");
    expect(row(P_NULL)).toBe("NULL|NULL");
    expect(sql(`select is_anonymized::text from public.contacts where id = '${TARGET}';`)).toBe("false");

    sql(`select public.fn_lgpd_cascade_redact_contact('${ORG}', '${TARGET}', gen_random_uuid());`);
    sql(`select public.fn_lgpd_cascade_redact_contact('${ORG}', '${WITHOUT}', gen_random_uuid());`);


    expect(
      row(P_NULL),
      "a coluna nula recebeu o rótulo — a linha passou a afirmar que havia texto ali",
    ).toBe("NULL|NULL");
    expect(row(S_NULL), "o mesmo vale para o segundo contato").toBe("NULL|NULL");


    expect(row(P_FULL), "a coluna preenchida deixou de receber o rótulo").toBe(`${labelOf(TARGET)}|NULL`);
    expect(row(S_FULL), "o rótulo é o do CONTATO anonimizado, não o de outro").toBe(
      `${labelOf(WITHOUT)}|NULL`,
    );
    expect(labelOf(TARGET)).toMatch(/^Cliente Anonimizado #[0-9a-f]{8}$/);
    expect(labelOf(WITHOUT)).toMatch(/^Cliente Anonimizado #[0-9a-f]{8}$/);
    expect(labelOf(TARGET)).not.toBe(labelOf(WITHOUT));


    expect(row(P_FULL)).toContain("|NULL");
    expect(row(P_NULL)).toBe("NULL|NULL");


    expect(row(P_VIZ)).toBe("motivo da vizinha|nota da vizinha");
    expect(
      sql(`select count(*) from public.contacts where organization_id = '${ORG}' and is_anonymized;`),
    ).toBe("2");
  });
});
