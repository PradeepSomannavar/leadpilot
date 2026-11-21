import { beforeAll, describe, expect, it } from "vitest";

import { sql } from "./gov-helpers";

const ORG = "7a5f0011-0000-4000-8000-00000000000a";
const DONO = "7a5f0011-1111-4000-8000-000000000001";
/** Contato anonimizado com a seção AUSENTE declarada (módulo não instalado). */
const AUSENTE = "7a5f0011-2222-4000-8000-000000000001";
/** Contato anonimizado com a seção PRESENTE declarada (módulo instalado). */
const ALVO = "7a5f0011-2222-4000-8000-000000000002";
/** Nunca anonimizado: serve de prova de que só as linhas do contato saem. */
const VIZINHO = "7a5f0011-2222-4000-8000-000000000003";
/** Anonimizado com a seção QUEBRADA declarada — tem de falhar alto. */
const ERROU = "7a5f0011-2222-4000-8000-000000000004";

function rotuloDe(contactId: string): string {
  return sql(`select name from public.contacts where id = '${contactId}';`).trim().split("\n").at(-1) ?? "";
}

beforeAll(() => {
  sql(`
    insert into auth.users (id, email) values ('${DONO}', 'd8-secoes@invariant.test')
      on conflict (id) do nothing;
    insert into public.organizations (id, slug, legal_name, display_name)
      values ('${ORG}', 'secoes-modulo-lgpd', 'Seções de Módulo', 'Seções de Módulo')
      on conflict (id) do nothing;
    insert into public.contacts (id, organization_id, name) values
      ('${AUSENTE}', '${ORG}', 'Ana Ausente'),
      ('${ALVO}',    '${ORG}', 'Maria Alvo'),
      ('${VIZINHO}', '${ORG}', 'Joao Vizinho'),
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
     where c.id in ('${AUSENTE}', '${ALVO}', '${VIZINHO}', '${ERROU}');
  `);
});

/** Linha da tabela de mentira: `nome_livre|apelido`, com `<null>` para nulo. */
function linhaDe(contato: string): string {
  return sql(`
    select coalesce(nome_livre, '<null>') || '|' || coalesce(apelido, '<null>')
      from public.sonda_secao_modulo where contact_id = '${contato}';
  `);
}

/** Roda um script esperando FALHA; devolve o texto do erro, ou "" se passou. */
function tentar(script: string): string {
  try {
    sql(script);
    return "";
  } catch (e) {
    const erro = e as { stderr?: string; message?: string };
    return `${erro.stderr ?? ""}${erro.message ?? ""}`;
  }
}

function anonimizar(contato: string): void {
  sql(`select public.fn_lgpd_cascade_redact_contact('${ORG}', '${contato}', gen_random_uuid());`);
}

describe("D8 — a anonimização alcança as seções de módulo declaradas", () => {
  it("o mecanismo existe e o registro contém somente as seções declaradas de cadências", () => {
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
    // E o guard é o da D8, lido do catálogo (não do arquivo): o corpo tem de resolver a
    // tabela com to_regclass antes de qualquer comando.
    expect(sql(`
      select pg_get_functiondef(p.oid) from pg_proc p
       where p.proname = 'fn_lgpd_redigir_secoes_de_modulo'
         and p.pronamespace = 'public'::regnamespace;
    `)).toContain("to_regclass(");
  });

  it("MÓDULO NÃO INSTALADO: a seção declarada para tabela ausente PULA, sem erro", () => {
    // É o núcleo da D8. Sem o to_regclass, este `update` abortaria a anonimização inteira
    // de um contato numa instalação que nunca instalou o módulo.
    sql(`
      insert into public.modulo_secoes_lgpd (modulo, tabela, ligacao, colunas, colunas_rotulo)
      values ('sonda_desligado', 'sonda_tabela_de_modulo_ausente',
              'organization_id = $1 and contact_id = $2',
              '{nome_livre}'::text[], '{apelido}'::text[]);
    `);
    // Controle de seed: a linha existe e está legível ANTES — sem isto, "não mudou" seria
    // verde por ausência de linha.
    expect(linhaDe(AUSENTE)).toBe("O nome de Ana Ausente|querido Ana Ausente");

    expect(() => anonimizar(AUSENTE)).not.toThrow();
    expect(sql(`select is_anonymized::text from public.contacts where id = '${AUSENTE}';`)).toBe("true");
    // A seção apontava para uma tabela que não existe: nada foi tocado, e o contato foi
    // anonimizado do mesmo jeito. É esta a frase da D8.
    expect(linhaDe(AUSENTE)).toBe("O nome de Ana Ausente|querido Ana Ausente");
    expect(
      sql(`select count(*) from public.modulo_secoes_lgpd where modulo = 'sonda_desligado';`),
    ).toBe("1");
  });

  it("MÓDULO INSTALADO: a seção redige as colunas da PESSOA, e só as linhas do contato", () => {
    // Antes: o texto está legível — sem este controle, as asserções de baixo ficariam verdes
    // por ausência de linha.
    expect(linhaDe(ALVO)).toBe("O nome de Maria Alvo|querido Maria Alvo");

    sql(`
      insert into public.modulo_secoes_lgpd (modulo, tabela, ligacao, colunas, colunas_rotulo)
      values ('sonda', 'sonda_secao_modulo',
              'organization_id = $1 and contact_id = $2',
              '{nome_livre}'::text[], '{apelido}'::text[]);
    `);

    anonimizar(ALVO);

    expect(linhaDe(ALVO)).toBe(`<null>|${rotuloDe(ALVO)}`);
    // O vizinho é da MESMA organização e da MESMA tabela — e não é tocado.
    expect(linhaDe(VIZINHO)).toBe("O nome de Joao Vizinho|querido Joao Vizinho");
  });

  it("DECLARAÇÃO ERRADA: coluna que não existe é ERRO ALTO, nunca sucesso pela metade", () => {
    sql(`
      insert into public.modulo_secoes_lgpd (modulo, tabela, ligacao, colunas, colunas_rotulo)
      values ('sonda_quebrado', 'sonda_secao_modulo',
              'organization_id = $1 and contact_id = $2',
              '{coluna_que_nao_existe}'::text[], '{}'::text[]);
    `);

    const erro = tentar(
      `select public.fn_lgpd_cascade_redact_contact('${ORG}', '${ERROU}', gen_random_uuid());`,
    );
    expect(
      erro,
      "a anonimização devolveu SUCESSO com uma seção declarada errada — a pessoa ficaria " +
        "legível e o SLA seria marcado como cumprido",
    ).toContain("modulo_secao_invalida");
    expect(erro).toContain("sonda_quebrado");
    // A falha abortou a transação inteira: o contato NÃO foi anonimizado pela metade.
    expect(sql(`select is_anonymized::text from public.contacts where id = '${ERROU}';`)).toBe("false");

    sql(`delete from public.modulo_secoes_lgpd where modulo = 'sonda_quebrado';`);
  });

  it("SUPERFÍCIE: o registro e o gatilho ficam fora do papel de cliente (D4)", () => {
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
    for (const papel of ["anon", "authenticated"]) {
      expect(
        sql(`
          select case when to_regrole('${papel}') is null then 'sem-role'
                      when has_function_privilege('${papel}',
                             'public.fn_lgpd_redigir_secoes_de_modulo()', 'execute') then 'exposta'
                      else 'fechada' end;
        `),
        `gatilho de LGPD executável por ${papel}`,
      ).toBe("fechada");
    }
  });

  it("a segunda anonimização não redige de novo (o gatilho é a virada false → true)", () => {
    // A guarda `when (new.is_anonymized and not old.is_anonymized)` — repetir a chamada não
    // pode ser erro nem mudar o que já foi redigido.
    expect(() => anonimizar(ALVO)).not.toThrow();
    expect(linhaDe(ALVO)).toBe(`<null>|${rotuloDe(ALVO)}`);
    expect(linhaDe(VIZINHO)).toBe("O nome de Joao Vizinho|querido Joao Vizinho");
  });

  it("a contagem fecha: o que este arquivo cuida é isto, e não um subconjunto", () => {
    expect(sql(`select count(*) from public.sonda_secao_modulo;`)).toBe("4");
    expect(sql(`select count(*) from public.contacts where organization_id = '${ORG}';`)).toBe("4");
  });
});
