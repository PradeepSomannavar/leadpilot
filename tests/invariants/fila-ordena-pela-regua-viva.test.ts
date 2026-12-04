import { beforeAll, describe, expect, it } from "vitest";

import { ORDEM_DA_ESPERA } from "@/lib/inbox/comando-da-conversa";

import { GOV_ORG, GOV_SESSION, columnExists, seedGov, sql } from "./gov-helpers";

const CONV_INSISTE = "cccccccc-4070-4000-8000-000000000001";
const CONV_MEDIUM = "cccccccc-4070-4000-8000-000000000002";
const CONV_NEW = "cccccccc-4070-4000-8000-000000000003";
const CONTACT = (n: number) => `cccccccc-3070-4000-8000-00000000000${n}`;

const EXPECTED = `${CONV_INSISTE},${CONV_MEDIUM},${CONV_NEW}`;

function sortsBy(expression: string): string {
  return sql(
    `select string_agg(id::text, ',' order by ${expression}, id asc)
       from public.conversations
      where organization_id = '${GOV_ORG}'
        and id in ('${CONV_INSISTE}', '${CONV_MEDIUM}', '${CONV_NEW}');`,
  );
}

beforeAll(() => {
  seedGov();
  sql(`
    insert into public.contacts (id, organization_id, display_name)
      values
        ('${CONTACT(1)}', '${GOV_ORG}', 'Fila Regua Insiste'),
        ('${CONTACT(2)}', '${GOV_ORG}', 'Fila Regua Meio'),
        ('${CONTACT(3)}', '${GOV_ORG}', 'Fila Regua Nova')
      on conflict do nothing;

    insert into public.conversations
      (id, organization_id, contact_id, channel_session_id, status, last_inbound_at, awaiting_since)
      values
        ('${CONV_INSISTE}', '${GOV_ORG}', '${CONTACT(1)}', '${GOV_SESSION}', 'open', now() - interval '1 minute',   now() - interval '30 minutes'),
        ('${CONV_MEDIUM}',    '${GOV_ORG}', '${CONTACT(2)}', '${GOV_SESSION}', 'open', now() - interval '10 minutes', now() - interval '10 minutes'),
        ('${CONV_NEW}',    '${GOV_ORG}', '${CONTACT(3)}', '${GOV_SESSION}', 'open', now() - interval '2 minutes',  now() - interval '2 minutes')
      on conflict do nothing;
  `);
});

describe("Queue — the order comes from the living ruler, not a copy", () => {
  it("the WAITING_ORDEM column exists in the database that the kit installs", () => {
    expect(columnExists("conversations", ORDEM_DA_ESPERA.coluna)).toBe(true);
  });

  it("sorting by WAITING_ORDER puts the person who has been waiting the longest first — even if they have just insisted", () => {
    const direction = `${ORDEM_DA_ESPERA.opcoes.ascending ? "asc" : "desc"} ${
      ORDEM_DA_ESPERA.opcoes.nullsFirst ? "nulls first" : "nulls last"
    }`;
    expect(sortsBy(`${ORDEM_DA_ESPERA.coluna} ${direction}`)).toBe(EXPECTED);
  });

  it("the fixture DISCRIMINATES: the old ruler (last_inbound_at) produces another order", () => {
    expect(sortsBy("last_inbound_at asc nulls last")).not.toBe(EXPECTED);
  });
});
