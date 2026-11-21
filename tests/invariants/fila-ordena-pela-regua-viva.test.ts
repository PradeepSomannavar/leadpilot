import { beforeAll, describe, expect, it } from "vitest";

import { ORDEM_DA_ESPERA } from "@/lib/inbox/comando-da-conversa";

import { GOV_ORG, GOV_SESSION, columnExists, seedGov, sql } from "./gov-helpers";

const CONV_INSISTE = "cccccccc-4070-4000-8000-000000000001"; // espera 30 min, escreveu há 1 min
const CONV_MEIO = "cccccccc-4070-4000-8000-000000000002"; // espera 10 min
const CONV_NOVA = "cccccccc-4070-4000-8000-000000000003"; // espera 2 min
const CONTATO = (n: number) => `cccccccc-3070-4000-8000-00000000000${n}`;

const ESPERADA = `${CONV_INSISTE},${CONV_MEIO},${CONV_NOVA}`;

function ordenaPor(expressao: string): string {
  return sql(
    `select string_agg(id::text, ',' order by ${expressao}, id asc)
       from public.conversations
      where organization_id = '${GOV_ORG}'
        and id in ('${CONV_INSISTE}', '${CONV_MEIO}', '${CONV_NOVA}');`,
  );
}

beforeAll(() => {
  seedGov();
  sql(`
    insert into public.contacts (id, organization_id, display_name)
      values
        ('${CONTATO(1)}', '${GOV_ORG}', 'Fila Regua Insiste'),
        ('${CONTATO(2)}', '${GOV_ORG}', 'Fila Regua Meio'),
        ('${CONTATO(3)}', '${GOV_ORG}', 'Fila Regua Nova')
      on conflict do nothing;

    insert into public.conversations
      (id, organization_id, contact_id, channel_session_id, status, last_inbound_at, awaiting_since)
      values
        ('${CONV_INSISTE}', '${GOV_ORG}', '${CONTATO(1)}', '${GOV_SESSION}', 'open', now() - interval '1 minute',   now() - interval '30 minutes'),
        ('${CONV_MEIO}',    '${GOV_ORG}', '${CONTATO(2)}', '${GOV_SESSION}', 'open', now() - interval '10 minutes', now() - interval '10 minutes'),
        ('${CONV_NOVA}',    '${GOV_ORG}', '${CONTATO(3)}', '${GOV_SESSION}', 'open', now() - interval '2 minutes',  now() - interval '2 minutes')
      on conflict do nothing;
  `);
});

describe("Fila — a ordem vem da régua viva, não de uma cópia", () => {
  it("a coluna de ORDEM_DA_ESPERA existe no banco que o kit instala", () => {
    expect(columnExists("conversations", ORDEM_DA_ESPERA.coluna)).toBe(true);
  });

  it("ordenar por ORDEM_DA_ESPERA põe quem espera há mais tempo em primeiro — mesmo que ele tenha acabado de insistir", () => {
    const direcao = `${ORDEM_DA_ESPERA.opcoes.ascending ? "asc" : "desc"} ${
      ORDEM_DA_ESPERA.opcoes.nullsFirst ? "nulls first" : "nulls last"
    }`;
    expect(ordenaPor(`${ORDEM_DA_ESPERA.coluna} ${direcao}`)).toBe(ESPERADA);
  });

  it("a fixture DISCRIMINA: a régua antiga (last_inbound_at) produz outra ordem", () => {
    expect(ordenaPor("last_inbound_at asc nulls last")).not.toBe(ESPERADA);
  });
});
