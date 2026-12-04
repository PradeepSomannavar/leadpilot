import { beforeAll, describe, expect, it } from "vitest";

import { GOV_ORG, GOV_SESSION, GOV_VIEWER, seedGov, sql } from "./gov-helpers";

const CONTACT = "cccccccc-9312-4000-8000-000000000001";
const CONVERSATION = "cccccccc-9312-4000-8000-000000000002";
const RECEIPT = "cccccccc-9312-4000-8000-000000000003";
const STRANGE = "cccccccc-9312-4000-8000-0000000000ff";

beforeAll(() => {
  seedGov();
});


function measurement(output: string, label: string): string | undefined {
  return output
    .split("\n")
    .find((l) => l.startsWith(`${label}=`))
    ?.slice(label.length + 1);
}

describe("payment_receipts: the receipt survives the deleted conversation", () => {
  it("deleting the contact leaves the paid receipt with null conversation_id, and the organization still reads it", () => {
    const output = sql(`
      begin;
      insert into public.contacts (id, organization_id, display_name)
        values ('${CONTACT}', '${GOV_ORG}', 'Contato do recebimento 9312');
      insert into public.conversations (id, organization_id, contact_id, channel_session_id, status)
        values ('${CONVERSATION}', '${GOV_ORG}', '${CONTACT}', '${GOV_SESSION}', 'open');
      insert into public.pagamento_recebimentos
        (id, organization_id, conversation_id, provedor, aviso_token_hash, valor_cents, status, pago_em, external_id)
      values ('${RECEIPT}', '${GOV_ORG}', '${CONVERSATION}', 'infinitepay',
              encode(sha256(convert_to('recebimento-9312', 'UTF8')), 'hex'), 15000, 'paga', now(), 'slug-9312');

      select 'antes=' || coalesce(conversation_id::text, 'nulo')
        from public.pagamento_recebimentos where id = '${RECEIPT}';

      select 'apagou=' || public.fn_apagar_contato_com_historico('${CONTACT}', '${GOV_ORG}')::text;

      select 'conversa=' || count(*) from public.conversations where id = '${CONVERSATION}';
      select 'depois=' || coalesce(
        (select coalesce(conversation_id::text, 'nulo') || '|' || status || '|' || valor_cents || '|' || (pago_em is not null)
           from public.pagamento_recebimentos where id = '${RECEIPT}'),
        'sumiu');

      set local role authenticated;
      select 'claims=' || set_config('request.jwt.claims', '{"sub":"${GOV_VIEWER}"}', true);
      select 'membro_le=' || count(*) from public.pagamento_recebimentos where id = '${RECEIPT}';
      select 'claims=' || set_config('request.jwt.claims', '{"sub":"${STRANGE}"}', true);
      select 'estranho_le=' || count(*) from public.pagamento_recebimentos where id = '${RECEIPT}';
      rollback;
    `);


    expect(measurement(output, "antes")).toBe(CONVERSATION);
    expect(measurement(output, "apagou")).toBe("true");
    expect(measurement(output, "conversa"), "a conversa saiu com o contato").toBe("0");
    expect(measurement(output, "depois"), "o recebimento pago fica, sem conversa").toBe("nulo|paga|15000|true");
    expect(measurement(output, "membro_le"), "quem é da organização lê o recebimento sem conversa").toBe("1");
    expect(measurement(output, "estranho_le"), "quem não é da organização não lê").toBe("0");
  });

  it("the FK of the conversation is `on delete set null` and the column accepts null", () => {
    expect(
      sql(`
        select c.confdeltype::text || '|' || a.attnotnull
          from pg_constraint c
          join pg_attribute a on a.attrelid = c.conrelid and a.attnum = c.conkey[1]
         where c.conrelid = 'public.pagamento_recebimentos'::regclass
           and c.contype = 'f'
           and c.confrelid = 'public.conversations'::regclass;
      `),
    ).toBe("n|false");
  });
});
