import { beforeAll, describe, expect, it } from "vitest";

import {
  normalizarTermoDeBusca,
  termoSeguroParaOr,
  termoSemAcento,
} from "@/lib/inbox/termo-de-busca";

import { lastLine, sql } from "./gov-helpers";

const ORG = "39180000-0000-4000-8000-000000000101";
const ORG_B = "39180000-0000-4000-8000-000000000102";

type contact = {
  id: string;
  org: string;
  display: string | null;
  nome: string | null;
  agenda: string | null;
};

const C = (
  suffix: number,
  org: string,
  display: string | null,
  name: string | null = null,
  calendar: string | null = null,
): contact => ({
  id: `3918aaaa-4444-4000-8000-0000000000${String(suffix).padStart(2, "0")}`,
  org,
  display,
  nome: name,
  agenda: calendar,
});

const CONTACTS: contact[] = [
  C(1, ORG, "Andréia Souza"),
  C(2, ORG, null, "Letícia Lima"),
  C(3, ORG, "João Pereira"),
  C(4, ORG, "Conceição Alves"),
  C(5, ORG, "Júlia Ramos"),
  C(6, ORG, "Ana-Maria Silva"),
  C(7, ORG, "D'Avila Costa"),

  C(8, ORG, "Maria 100% Certeza"),


  C(9, ORG, null, null, "Joaquim da Agenda"),

  C(10, ORG_B, "Andréia de Outra Org"),
  C(11, ORG, "Peña & Müller"),
];

const lit = (v: string) => `'${v.replace(/'/g, "''")}'`;

function padraoOfHandler(term: string): string {
  const s = termoSemAcento(termoSeguroParaOr(normalizarTermoDeBusca(term)));
  return `%${s.replace(/\*/g, "%")}%`;
}


function find(
  term: string,
  column: "busca_sem_acento" | "busca_sem_acento_sem_agenda" = "busca_sem_acento",
  org = ORG,
): string[] {
  const out = sql(`
    select 'C:' || id
      from public.contacts
     where organization_id = ${lit(org)}
       and is_anonymized = false
       and ${column} like ${lit(padraoOfHandler(term))}
     order by id;
  `);
  return out
    .split("\n")
    .map((l) => l.trim())
    .filter((l) => l.startsWith("C:"))
    .map((l) => l.slice(2));
}

const id = (n: number) => CONTACTS[n - 1]!.id;

beforeAll(() => {
  sql(`
    insert into public.organizations (id, slug, legal_name, display_name)
      values (${lit(ORG)}, 'busca-contatos-3918-a', 'Contatos A', 'Contatos A'),
             (${lit(ORG_B)}, 'busca-contatos-3918-b', 'Contatos B', 'Contatos B')
      on conflict (id) do nothing;
  `);
  for (const c of CONTACTS) {
    sql(`
      insert into public.contacts (id, organization_id, display_name, name, address_book_name)
        values (${lit(c.id)}, ${lit(c.org)},
                ${c.display === null ? "null" : lit(c.display)},
                ${c.nome === null ? "null" : lit(c.nome)},
                ${c.agenda === null ? "null" : lit(c.agenda)})
        on conflict (id) do update
          set display_name = excluded.display_name,
              name = excluded.name,
              address_book_name = excluded.address_book_name,
              is_anonymized = false;
    `);
  }
});

describe("contact search without accent — the bank", () => {
  it("the two columns exist and are GENERATED", () => {
    const state = sql(`
      select column_name || ':' || is_generated
        from information_schema.columns
       where table_schema = 'public'
         and table_name = 'contacts'
         and column_name in ('busca_sem_acento', 'busca_sem_acento_sem_agenda')
       order by column_name;
    `);
    expect(state.split("\n")).toEqual([
      "busca_sem_acento:ALWAYS",
      "busca_sem_acento_sem_agenda:ALWAYS",
    ]);
  });

  it("the agent column does not carry the name of the agenda; the one in the list loads", () => {
    expect(find("joaquim")).toEqual([id(9)]);
    expect(find("joaquim", "busca_sem_acento_sem_agenda")).toEqual([]);

    expect(find("andreia", "busca_sem_acento_sem_agenda")).toEqual([id(1)]);
  });

  it("the couples in the story get married in BOTH ways", () => {
    expect(find("Andreia")).toEqual([id(1)]);
    expect(find("Andréia")).toEqual([id(1)]);

    expect(find("Leticia")).toEqual([id(2)]);
    expect(find("Letícia")).toEqual([id(2)]);

    expect(find("Joao")).toEqual([id(3)]);
    expect(find("João")).toEqual([id(3)]);

    expect(find("Conceicao")).toEqual([id(4)]);
    expect(find("Conceição")).toEqual([id(4)]);

    expect(find("Julia")).toEqual([id(5)]);
    expect(find("Júlia")).toEqual([id(5)]);
  });

  it("cashier remains indifferent", () => {
    expect(find("ANDREIA")).toEqual([id(1)]);
    expect(find("aNdRéIa")).toEqual([id(1)]);
  });

  it("accent outside Portuguese house — 'Pena' finds 'Peña', 'Muller' finds 'Müller'", () => {


    expect(find("Pena")).toEqual([id(11)]);
    expect(find("Muller")).toEqual([id(11)]);
  });

  it("hyphen and apostrophe work", () => {
    expect(find("Ana-Maria")).toEqual([id(6)]);
    expect(find("ana maria")).toEqual([id(6)]);
    expect(find("D'Avila")).toEqual([id(7)]);
  });

  it("does not become 'finds everything': unrelated term remains empty", () => {
    expect(find("Zebedeu")).toEqual([]);
    expect(find("Andreia Josefina")).toEqual([]);
  });

  it("the organization remains stuck — the same term does not reach another tenant", () => {
    expect(find("Andreia", "busca_sem_acento", ORG)).toEqual([id(1)]);
    expect(find("Andreia", "busca_sem_acento", ORG_B)).toEqual([id(10)]);
  });

  it("the `%` and `_` entered are literals, not wildcards", () => {
    expect(find("%"), "o `%` virou curinga: a busca passou a casar tudo").toEqual([id(8)]);
    expect(find("_")).toEqual([]);
    expect(find("maria 100%")).toEqual([id(8)]);
  });

  it("trigram index serves full column query", () => {


    const plan = sql(`
      begin;
      set local enable_seqscan = off;
      explain (costs off) select id from public.contacts where busca_sem_acento like '%andreia%';
      rollback;
    `);
    expect(plan, "o índice existe mas o plano não o alcança").toContain(
      "idx_contacts_busca_sem_acento_trgm",
    );
  });

  it("the agent column does NOT have an index — and the cost of this is declared", () => {
    const indices = sql(`
      select count(*) from pg_indexes
       where schemaname = 'public'
         and tablename = 'contacts'
         and indexdef like '%busca_sem_acento_sem_agenda%';
    `);
    expect(lastLine(indices)).toBe("0");
  });
});
