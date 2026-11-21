import { beforeAll, describe, expect, it } from "vitest";

import { termoSemAcento } from "@/lib/inbox/termo-de-busca";

import { lastLine, sql } from "./gov-helpers";

const ORG = "39180000-0000-4000-8000-000000000001";

/** Um contato por par do relato, mais o de `%` e o que será anonimizado. */
const CONTATOS: Array<{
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
  // O nome da agenda do celular só existe lá (#2439): a busca tem de alcançá-lo.
  {
    id: "39180000-3333-4000-8000-000000000006",
    display: null,
    nome: null,
    agenda: "Joaquim da Agenda",
  },
  // Controle do curinga: um `%` LITERAL no nome. Sem o escape, buscar `%`
  // devolveria a organização inteira.
  {
    id: "39180000-3333-4000-8000-000000000007",
    display: "Maria 100% Certeza",
    nome: null,
    agenda: null,
  },
  // Vai ser anonimizado no último caso.
  {
    id: "39180000-3333-4000-8000-000000000008",
    display: "Titular Anonimizado",
    nome: null,
    agenda: null,
  },
];

const lit = (v: string) => `'${v.replace(/'/g, "''")}'`;

function padraoDoHandler(termo: string): string {
  return `%${termoSemAcento(termo).replace(/[%_\\]/g, (m) => `\\${m}`)}%`;
}

/** Ids da organização que casam o termo, na mesma forma que o handler usa. */
function achar(termo: string): string[] {
  const out = sql(`
    select 'C:' || id
      from public.contacts
     where organization_id = ${lit(ORG)}
       and is_anonymized = false
       and busca_sem_acento like ${lit(padraoDoHandler(termo))}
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
  for (const c of CONTATOS) {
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

describe("busca do inbox sem acento — o banco", () => {
  it("a coluna existe, é GERADA, e é gerada das três colunas de nome", () => {
    expect(
      lastLine(
        sql(`select is_generated || ':' || data_type from information_schema.columns
              where table_schema = 'public' and table_name = 'contacts'
                and column_name = 'busca_sem_acento';`),
      ),
      "a coluna `contacts.busca_sem_acento` não nasceu GERADA — uma coluna mantida à mão " +
        "guarda o nome antigo depois da anonimização",
    ).toBe("ALWAYS:text");

    const expressao = lastLine(
      sql(`select pg_get_expr(d.adbin, d.adrelid)
             from pg_attrdef d
             join pg_attribute a on a.attrelid = d.adrelid and a.attnum = d.adnum
            where d.adrelid = 'public.contacts'::regclass
              and a.attname = 'busca_sem_acento';`),
    );
    // Controle de vacuidade: sem estes três, a coluna poderia estar normalizando
    // um campo só e passar em todos os pares abaixo.
    for (const coluna of ["display_name", "name", "address_book_name"]) {
      expect(expressao, `a coluna gerada ignora \`${coluna}\``).toContain(coluna);
    }
    expect(expressao, "a coluna gerada não passa por `f_unaccent`").toContain("f_unaccent");
  });

  it("⭐ os pares do relato casam nos DOIS sentidos", () => {
    const pares: Array<[semAcento: string, comAcento: string, id: string]> = [
      ["andreia", "Andréia", CONTATOS[0]!.id],
      ["leticia", "Letícia", CONTATOS[1]!.id],
      ["joao", "João", CONTATOS[2]!.id],
      ["conceicao", "Conceição", CONTATOS[3]!.id],
      ["julia", "Júlia", CONTATOS[4]!.id],
      // O nome da agenda do celular (#2439): a lista o mostra, a busca o acha.
      ["joaquim", "Joaquim", CONTATOS[5]!.id],
    ];

    for (const [semAcento, comAcento, id] of pares) {
      expect(achar(semAcento), `"${semAcento}" não achou o contato "${comAcento}"`).toContain(id);
      expect(achar(comAcento), `"${comAcento}" não achou o próprio contato`).toContain(id);
      // A direção que a issue relata como "e o contrário também": maiúscula não
      // pode atrapalhar (o `like` é case-sensitive; a coluna é minúscula).
      expect(
        achar(comAcento.toUpperCase()),
        `"${comAcento.toUpperCase()}" não achou o contato`,
      ).toContain(id);
    }
  });

  it("⭐ a regra do TypeScript e a do banco são a MESMA (matriz de nomes)", () => {
    const nomes = [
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
    for (const nome of nomes) {
      const noBanco = lastLine(
        sql(`select encode(convert_to(lower(public.f_unaccent(${lit(nome)})), 'UTF8'), 'hex');`),
      );
      const noTs = Buffer.from(termoSemAcento(nome), "utf8").toString("hex");
      if (noBanco !== noTs) {
        divergentes.push(`${JSON.stringify(nome)} → banco ${noBanco} × TS ${noTs}`);
      }
    }

    expect(
      divergentes,
      "a normalização do banco e a do TypeScript divergiram — o termo limpo não casa mais " +
        "a coluna, e nenhum dos dois lados acusa sozinho",
    ).toEqual([]);
  });

  it("⛔ o `%` digitado continua LITERAL — não abre a busca", () => {
    expect(achar("%"), "o `%` virou curinga: a busca passou a casar tudo").toEqual([
      CONTATOS[6]!.id,
    ]);
    expect(achar("_"), "o `_` virou curinga de um caractere").toEqual([]);
    expect(achar("maria 100%"), "o `%` literal dentro do nome não foi achado").toEqual([
      CONTATOS[6]!.id,
    ]);
  });

  it("a coluna gerada não guarda o nome de contato anonimizado (LGPD)", () => {
    const alvo = CONTATOS[7]!.id;
    sql(`
      update public.contacts
         set display_name = null, name = null, address_book_name = null
       where id = ${lit(alvo)};
    `);
    expect(
      lastLine(
        sql(
          `select coalesce(busca_sem_acento, '<nulo>') from public.contacts where id = ${lit(alvo)};`,
        ),
      ),
    ).toBe("");
    expect(
      achar("anonimizado"),
      "o nome antigo continua encontrável depois de apagar o campo",
    ).not.toContain(alvo);
  });

  it("o índice de trigrama serve a consulta (e o limite dele está declarado)", () => {
    const plano = sql(`
      begin;
      set local enable_seqscan = off;
      explain (costs off) select id from public.contacts where busca_sem_acento like '%andreia%';
      rollback;
    `);
    expect(plano, "o índice existe mas o plano não o alcança").toContain(
      "idx_contacts_busca_sem_acento_trgm",
    );

    const planoCurto = sql(`
      begin;
      set local enable_seqscan = off;
      explain (costs off) select id from public.contacts where busca_sem_acento like '%an%';
      rollback;
    `);
    expect(
      planoCurto,
      "o plano mudou de forma para termo curto — reveja o limite declarado",
    ).toContain("busca_sem_acento");
  });
});
