import { beforeAll, describe, expect, it } from "vitest";

import { sql } from "./gov-helpers";

const ORG = "7a5f0011-0000-4000-8000-00000000000a";
const OWNER = "7a5f0011-1111-4000-8000-000000000001";

const AUSENTE = "7a5f0011-2222-4000-8000-000000000001";

const TARGET = "7a5f0011-2222-4000-8000-000000000002";

const NEIGHBOR = "7a5f0011-2222-4000-8000-000000000003";

const ERROU = "7a5f0011-2222-4000-8000-000000000004";

function labelOf(contactId: string): string {
  return sql(`select name from public.contacts where id = '${contactId}';`).trim().split("\n").at(-1) ?? "";
}

beforeAll(() => {
  sql(`
    insert into auth.users (id, email) values ('${OWNER}', 'd8-secoes@invariant.test')
      on conflict (id) do nothing;
    insert into public.organizations (id, slug, legal_name, display_name)
      values ('${ORG}', 'secoes-modulo-lgpd', 'Seções de Módulo', 'Seções de Módulo')
      on conflict (id) do nothing;
    insert into public.contacts (id, organization_id, name) values
      ('${AUSENTE}', '${ORG}', 'Ana Ausente'),
      ('${TARGET}',    '${ORG}', 'Maria Alvo'),
      ('${NEIGHBOR}', '${ORG}', 'Joao Vizinho'),
      ('${ERROU}',   '${ORG}', 'Rita Errada')
      on conflict (id) do nothing;

    -- A tabela de MENTIRA: guarda texto livre sobre a pessoa, como faria um módulo real.
    -- Existe SÓ no banco deste arquivo (cada invariante tem o seu), então nenhum outro gate
    -- a enxerga — em particular o de decisão por tabela, que deriva do catálogo de FKs.
    create table if not exists public.sonda_secao_modulo (
      id uuid primary key default gen_random_uuid(),
      organization_id uuid not null references public.organizations(id) on delete cascade,
      contact_id uuid references public.contacts(id) on delete cascade,
      nome_livre text,
      apelido text
    );

    insert into public.sonda_secao_modulo (organization_id, contact_id, nome_livre, apelido)
    select '${ORG}', c.id, 'O nome de ' || c.name, 'querido ' || c.name
      from public.contacts c
     where c.id in ('${AUSENTE}', '${TARGET}', '${NEIGHBOR}', '${ERROU}');
  `);
});


function rowOf(contact: string): string {
  return sql(`
    select coalesce(nome_livre, '<null>') || '|' || coalesce(apelido, '<null>')
      from public.sonda_secao_modulo where contact_id = '${contact}';
  `);
}


function attemptOperation(script: string): string {
  try {
    sql(script);
    return "";
  } catch (e) {
    const error = e as { stderr?: string; message?: string };
    return `${error.stderr ?? ""}${error.message ?? ""}`;
  }
}

function anonymize(contact: string): void {
  sql(`select public.fn_lgpd_cascade_redact_contact('${ORG}', '${contact}', gen_random_uuid());`);
}

describe("D8 — anonymization reaches declared module sections", () => {
  it("the mechanism exists and the record contains only the declared sections of cadences", () => {
    expect(sql(`select (to_regclass('public.modulo_secoes_lgpd') is not null)::text;`)).toBe("true");
    expect(
      sql(`select count(*) from pg_proc where proname = 'fn_lgpd_redigir_secoes_de_modulo'
             and pronamespace = 'public'::regnamespace;`),
    ).toBe("1");
    expect(
      sql(`select count(*) from pg_trigger t join pg_class c on c.oid = t.tgrelid
             where c.relname = 'contacts' and t.tgname = 'trg_lgpd_secoes_de_modulo'
               and not t.tgisinternal;`),
    ).toBe("1");
    expect(sql(`select coalesce(string_agg(modulo || '/' || tabela, '|' order by modulo, tabela), '')
      from public.modulo_secoes_lgpd;`)).toBe("cadencias/email_cadence_enrollments|cadencias/email_cadence_events");
    expect(sql(`select count(*) from public.modulo_secoes_lgpd where modulo = 'honorarios';`)).toBe("0");


    expect(sql(`
      select pg_get_functiondef(p.oid) from pg_proc p
       where p.proname = 'fn_lgpd_redigir_secoes_de_modulo'
         and p.pronamespace = 'public'::regnamespace;
    `)).toContain("to_regclass(");
  });

  it("MODULE NOT INSTALLED: the section declared for missing table SKIP, without error", () => {


    sql(`
      insert into public.modulo_secoes_lgpd (modulo, tabela, ligacao, colunas, colunas_rotulo)
      values ('sonda_desligado', 'sonda_tabela_de_modulo_ausente',
              'organization_id = $1 and contact_id = $2',
              '{nome_livre}'::text[], '{apelido}'::text[]);
    `);


    expect(rowOf(AUSENTE)).toBe("O nome de Ana Ausente|querido Ana Ausente");

    expect(() => anonymize(AUSENTE)).not.toThrow();
    expect(sql(`select is_anonymized::text from public.contacts where id = '${AUSENTE}';`)).toBe("true");


    expect(rowOf(AUSENTE)).toBe("O nome de Ana Ausente|querido Ana Ausente");
    expect(
      sql(`select count(*) from public.modulo_secoes_lgpd where modulo = 'sonda_desligado';`),
    ).toBe("1");
  });

  it("INSTALLED MODULE: the section writes the PERSON columns, and only the contact lines", () => {


    expect(rowOf(TARGET)).toBe("O nome de Maria Alvo|querido Maria Alvo");

    sql(`
      insert into public.modulo_secoes_lgpd (modulo, tabela, ligacao, colunas, colunas_rotulo)
      values ('sonda', 'sonda_secao_modulo',
              'organization_id = $1 and contact_id = $2',
              '{nome_livre}'::text[], '{apelido}'::text[]);
    `);

    anonymize(TARGET);

    expect(rowOf(TARGET)).toBe(`<null>|${labelOf(TARGET)}`);

    expect(rowOf(NEIGHBOR)).toBe("O nome de Joao Vizinho|querido Joao Vizinho");
  });

  it("WRONG STATEMENT: column that does not exist is a HIGH ERROR, never a half success", () => {
    sql(`
      insert into public.modulo_secoes_lgpd (modulo, tabela, ligacao, colunas, colunas_rotulo)
      values ('sonda_quebrado', 'sonda_secao_modulo',
              'organization_id = $1 and contact_id = $2',
              '{coluna_que_nao_existe}'::text[], '{}'::text[]);
    `);

    const error = attemptOperation(
      `select public.fn_lgpd_cascade_redact_contact('${ORG}', '${ERROU}', gen_random_uuid());`,
    );
    expect(
      error,
      "a anonimização devolveu SUCESSO com uma seção declarada errada — a pessoa ficaria " +
        "legível e o SLA seria marcado como cumprido",
    ).toContain("modulo_secao_invalida");
    expect(error).toContain("sonda_quebrado");

    expect(sql(`select is_anonymized::text from public.contacts where id = '${ERROU}';`)).toBe("false");

    sql(`delete from public.modulo_secoes_lgpd where modulo = 'sonda_quebrado';`);
  });

  it("SURFACE: registration and trigger are outside the client role (D4)", () => {
    expect(
      sql(`
        select case when to_regrole('anon') is null then 'sem-role'
                    when has_table_privilege('anon', 'public.modulo_secoes_lgpd', 'insert') then 'exposta'
                    else 'fechada' end;
      `),
    ).toBe("fechada");
    expect(
      sql(`
        select case when to_regrole('authenticated') is null then 'sem-role'
                    when has_table_privilege('authenticated', 'public.modulo_secoes_lgpd', 'insert') then 'exposta'
                    else 'fechada' end;
      `),
    ).toBe("fechada");
    for (const role of ["anon", "authenticated"]) {
      expect(
        sql(`
          select case when to_regrole('${role}') is null then 'sem-role'
                      when has_function_privilege('${role}',
                             'public.fn_lgpd_redigir_secoes_de_modulo()', 'execute') then 'exposta'
                      else 'fechada' end;
        `),
        `gatilho de LGPD executável por ${role}`,
      ).toBe("fechada");
    }
  });

  it("the second anonymization does not redact again (the trigger is the false → true turn)", () => {


    expect(() => anonymize(TARGET)).not.toThrow();
    expect(rowOf(TARGET)).toBe(`<null>|${labelOf(TARGET)}`);
    expect(rowOf(NEIGHBOR)).toBe("O nome de Joao Vizinho|querido Joao Vizinho");
  });

  it("the count closes: what this file takes care of is this, and not a subset", () => {
    expect(sql(`select count(*) from public.sonda_secao_modulo;`)).toBe("4");
    expect(sql(`select count(*) from public.contacts where organization_id = '${ORG}';`)).toBe("4");
  });
});
