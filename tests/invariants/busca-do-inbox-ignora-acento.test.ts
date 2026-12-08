import { beforeAll, describe, expect, it } from "vitest";

import { termWithoutAccents } from "@/lib/inbox/termo-de-busca";

import { lastLine, sql } from "./gov-helpers";

const ORG = "39180000-0000-4000-8000-000000000001";


const CONTACTS: Array<{
  id: string;
  display: string | null;
  nome: string | null;
  agenda: string | null;
}> = [
  {
    id: "39180000-3333-4000-8000-000000000001",
    display: "Andréia Souza",
    nome: null,
    agenda: null,
  },
  { id: "39180000-3333-4000-8000-000000000002", display: null, nome: "Letícia Lima", agenda: null },
  { id: "39180000-3333-4000-8000-000000000003", display: "João Pereira", nome: null, agenda: null },
  {
    id: "39180000-3333-4000-8000-000000000004",
    display: "Conceição Alves",
    nome: null,
    agenda: null,
  },
  { id: "39180000-3333-4000-8000-000000000005", display: "Julia Ramos", nome: null, agenda: null },

  {
    id: "39180000-3333-4000-8000-000000000006",
    display: null,
    nome: null,
    agenda: "Joaquim da Agenda",
  },


  {
    id: "39180000-3333-4000-8000-000000000007",
    display: "Maria 100% Certeza",
    nome: null,
    agenda: null,
  },

  {
    id: "39180000-3333-4000-8000-000000000008",
    display: "Titular Anonimizado",
    nome: null,
    agenda: null,
  },
];

const lit = (v: string) => `'${v.replace(/'/g, "''")}'`;

function padraoOfHandler(term: string): string {
  return `%${termWithoutAccents(term).replace(/[%_\\]/g, (m) => `\\${m}`)}%`;
}


function find(term: string): string[] {
  const out = sql(`
    select 'C:' || id
      from public.contacts
     where organization_id = ${lit(ORG)}
       and is_anonymized = false
       and busca_sem_acento like ${lit(padraoOfHandler(term))}
     order by id;
  `);
  return out
    .split("\n")
    .map((l) => l.trim())
    .filter((l) => l.startsWith("C:"))
    .map((l) => l.slice(2));
}

beforeAll(() => {
  sql(`
    insert into public.organizations (id, slug, legal_name, display_name)
      values (${lit(ORG)}, 'busca-sem-acento-3918', 'Busca sem acento', 'Busca sem acento')
      on conflict (id) do nothing;
  `);
  for (const c of CONTACTS) {
    sql(`
      insert into public.contacts (id, organization_id, display_name, name, address_book_name)
        values (${lit(c.id)}, ${lit(ORG)}, ${c.display === null ? "null" : lit(c.display)},
                ${c.nome === null ? "null" : lit(c.nome)}, ${c.agenda === null ? "null" : lit(c.agenda)})
        on conflict (id) do update
          set display_name = excluded.display_name,
              name = excluded.name,
              address_book_name = excluded.address_book_name,
              is_anonymized = false;
    `);
  }
});

describe("inbox search without accent — the bank", () => {
  it("the column exists, is GENERATED, and is generated from the three name columns", () => {
    expect(
      lastLine(
        sql(`select is_generated || ':' || data_type from information_schema.columns
              where table_schema = 'public' and table_name = 'contacts'
                and column_name = 'busca_sem_acento';`),
      ),
      "a coluna `contacts.busca_sem_acento` não nasceu GERADA — uma coluna mantida à mão " +
        "guarda o nome antigo depois da anonimização",
    ).toBe("ALWAYS:text");

    const expression = lastLine(
      sql(`select pg_get_expr(d.adbin, d.adrelid)
             from pg_attrdef d
             join pg_attribute a on a.attrelid = d.adrelid and a.attnum = d.adnum
            where d.adrelid = 'public.contacts'::regclass
              and a.attname = 'busca_sem_acento';`),
    );


    for (const column of ["display_name", "name", "address_book_name"]) {
      expect(expression, `a coluna gerada ignora \`${column}\``).toContain(column);
    }
    expect(expression, "a coluna gerada não passa por `f_unaccent`").toContain("f_unaccent");
  });

  it("⭐ the couples in the story get married in BOTH ways", () => {
    const pairs: Array<[semAcento: string, comAcento: string, id: string]> = [
      ["andreia", "Andréia", CONTACTS[0]!.id],
      ["leticia", "Letícia", CONTACTS[1]!.id],
      ["joao", "João", CONTACTS[2]!.id],
      ["conceicao", "Conceição", CONTACTS[3]!.id],
      ["julia", "Júlia", CONTACTS[4]!.id],

      ["joaquim", "Joaquim", CONTACTS[5]!.id],
    ];

    for (const [withoutAccent, withAccent, id] of pairs) {
      expect(find(withoutAccent), `"${withoutAccent}" não achou o contato "${withAccent}"`).toContain(id);
      expect(find(withAccent), `"${withAccent}" não achou o próprio contato`).toContain(id);


      expect(
        find(withAccent.toUpperCase()),
        `"${withAccent.toUpperCase()}" não achou o contato`,
      ).toContain(id);
    }
  });

  it("⭐ the TypeScript rule and the bank rule are the SAME (name array)", () => {
    const names = [
      "Andréia",
      "Letícia",
      "João",
      "Conceição",
      "Júlia",
      "Ávila",
      "Ângela",
      "Antônio",
      "Luís",
      "Íris",
      "Ürsula",
      "Öster",
      "Ñandu",
      "Çedilha",
      "Øyvind",
      "Łukasz",
      "Straße",
      "Ægir",
      "Œuvre",
      "Þór",
      "Mãe d'Água",
      "  espaços  ",
      "MAIÚSCULA",
      "",
    ];

    const divergentes: string[] = [];
    for (const name of names) {
      const inDatabase = lastLine(
        sql(`select encode(convert_to(lower(public.f_unaccent(${lit(name)})), 'UTF8'), 'hex');`),
      );
      const inTs = Buffer.from(termWithoutAccents(name), "utf8").toString("hex");
      if (inDatabase !== inTs) {
        divergentes.push(`${JSON.stringify(name)} → banco ${inDatabase} × TS ${inTs}`);
      }
    }

    expect(
      divergentes,
      "a normalização do banco e a do TypeScript divergiram — o termo limpo não casa mais " +
        "a coluna, e nenhum dos dois lados acusa sozinho",
    ).toEqual([]);
  });

  it("⛔ the `%` typed remains LITERAL — does not open the search", () => {
    expect(find("%"), "o `%` virou curinga: a busca passou a casar tudo").toEqual([
      CONTACTS[6]!.id,
    ]);
    expect(find("_"), "o `_` virou curinga de um caractere").toEqual([]);
    expect(find("maria 100%"), "o `%` literal dentro do nome não foi achado").toEqual([
      CONTACTS[6]!.id,
    ]);
  });

  it("the generated column does not store the anonymized contact name (LGPD)", () => {
    const target = CONTACTS[7]!.id;
    sql(`
      update public.contacts
         set display_name = null, name = null, address_book_name = null
       where id = ${lit(target)};
    `);
    expect(
      lastLine(
        sql(
          `select coalesce(busca_sem_acento, '<nulo>') from public.contacts where id = ${lit(target)};`,
        ),
      ),
    ).toBe("");
    expect(
      find("anonimizado"),
      "o nome antigo continua encontrável depois de apagar o campo",
    ).not.toContain(target);
  });

  it("the trigram index serves the query (and its limit is declared)", () => {
    const plan = sql(`
      begin;
      set local enable_seqscan = off;
      explain (costs off) select id from public.contacts where busca_sem_acento like '%andreia%';
      rollback;
    `);
    expect(plan, "o índice existe mas o plano não o alcança").toContain(
      "idx_contacts_busca_sem_acento_trgm",
    );

    const planShort = sql(`
      begin;
      set local enable_seqscan = off;
      explain (costs off) select id from public.contacts where busca_sem_acento like '%an%';
      rollback;
    `);
    expect(
      planShort,
      "o plano mudou de forma para termo curto — reveja o limite declarado",
    ).toContain("busca_sem_acento");
  });
});
