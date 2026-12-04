import { randomUUID } from "node:crypto";
import pg from "pg";
import { afterAll, beforeAll, describe, expect, it, vi } from "vitest";


vi.mock("@/lib/supabase/admin", () => ({ createAdminClient: vi.fn() }));

import type { ContatoDoAparelho } from "@/lib/channels";
import { ingestMetaAppContactSync } from "@/lib/channels/meta/ingest";
import type { AppContactSyncEvent } from "@/lib/channels/meta/webhook";
import { canonicalPhoneBR, phoneLookupVariants } from "@/lib/channels/phone-variants";
import { createAddressBookDependencies, synchronizePhoneAddressBook } from "@/lib/contacts/agenda-do-celular";
import { meetPgSupabase } from "../support/meet-pg-supabase";

const pool = new pg.Pool({
  connectionString: `postgresql://postgres:postgres@127.0.0.1:${process.env.TEST_DB_PORT ?? 54329}/postgres`,
  max: 5,
});

const ORG = "3432a000-0000-4000-8000-00000000000a";
const CONTACTAPAGADO = "3432a000-2222-4000-8000-000000000001";
const MEMBER = "3432a000-1111-4000-8000-000000000001";
const SESSION = "3432a000-3333-4000-8000-000000000001";

const PHONE = "5531988887777";
const PHONE_DELIVERED = "553188887777";

const { client } = meetPgSupabase(pool);


const VARIANTS = [...new Set([...phoneLookupVariants(PHONE_DELIVERED), `+${PHONE}`])];

async function countRecordsWithNumber(): Promise<number> {
  const r = await pool.query(
    `select count(*)::int as n from public.contacts
      where organization_id = $1 and phone_number = any($2::text[])`,
    [ORG, VARIANTS],
  );
  return (r.rows[0] as { n: number }).n;
}


async function recordAnonymizedIsLa(): Promise<boolean> {
  const r = await pool.query(
    `select (is_anonymized and phone_number is null) as ok
       from public.contacts where id = $1`,
    [CONTACTAPAGADO],
  );
  return (r.rows[0] as { ok: boolean } | undefined)?.ok === true;
}

async function noneRecordWithNumber(): Promise<void> {
  expect(await countRecordsWithNumber()).toBe(0);
  expect(await recordAnonymizedIsLa()).toBe(true);
}

beforeAll(async () => {
  await pool.query(
    `insert into public.organizations (id, slug, legal_name, display_name)
     values ($1, 'agenda-lgpd-3432', 'Agenda LGPD', 'Agenda LGPD')
     on conflict (id) do nothing`,
    [ORG],
  );
  await pool.query(
    `insert into public.contacts (id, organization_id, name, phone_number)
     values ($1, $2, 'Titular Apagado', $3)
     on conflict (id) do nothing`,
    [CONTACTAPAGADO, ORG, `+${PHONE}`],
  );


  await pool.query(`select public.fn_lgpd_cascade_redact_contact($1, $2, gen_random_uuid());`, [
    ORG,
    CONTACTAPAGADO,
  ]);
});

afterAll(async () => {
  await pool.end();
});

describe("the number erased upon request does not return through either door", () => {
  it("starting point: the number does not exist in a live record and the anonymized record was", async () => {
    await noneRecordWithNumber();


    const remained = await pool.query(
      `select count(*)::int as n from public.contact_phones
        where organization_id = $1 and phone_number = any($2::text[])`,
      [ORG, VARIANTS],
    );
    expect((remained.rows[0] as { n: number }).n).toBe(0);
  });

  it("without the question, the upsert RECREATES the form — it is the question that closes the door", async () => {
    const created = await pool.query(
      `select public.fn_upsert_wa_contact(
         p_org => $1, p_kind => 'phone', p_phone => $2, p_lid => null,
         p_chat_id => $3, p_notify => null) as id`,
      [ORG, `+${PHONE_DELIVERED}`, `${PHONE_DELIVERED}@c.us`],
    );
    expect((created.rows[0] as { id: string }).id).toBeTruthy();
    expect(await countRecordsWithNumber()).toBe(1);

    await pool.query(
      `delete from public.contacts where organization_id = $1 and phone_number = any($2::text[])`,
      [ORG, VARIANTS],
    );
    await noneRecordWithNumber();
  });

  it("coexistence port (smb_app_state_sync): ignores, and does not create token", async () => {
    const event: AppContactSyncEvent = {
      kind: "app_contact_sync",
      wabaId: "waba-3432",
      phoneNumberId: "phone-3432",
      phone: PHONE_DELIVERED,
      name: "Ana Souza",
      action: "add",
    };

    const r = await ingestMetaAppContactSync(client, event, {
      organizationId: ORG,
      channelSessionId: SESSION,
    });

    expect(r).toEqual({ status: "ignored", reason: "titular_apagado_a_pedido" });
    await noneRecordWithNumber();
  });

  it("cell phone calendar port: ignores, and does not create record", async () => {
    const contactOfDevice: ContatoDoAparelho = {
      id: `${PHONE_DELIVERED}@c.us`,
      name: "Ana Souza",
      pushname: null,
      isMyContact: true,
      isWAContact: true,
      isMe: false,
    };
    const deps = createAddressBookDependencies(client, async () => [contactOfDevice]);

    const summary = await synchronizePhoneAddressBook(
      {
        ...deps,


        audit: async () => undefined,
      },
      {
        organizationId: ORG,
        session: "sessao-3432",
        actorUserId: MEMBER,
        requestId: randomUUID(),
      },
    );

    expect(summary.importados).toBe(0);
    expect(summary.ignorados).toBe(1);

    expect(summary.erros).toBe(0);
    await noneRecordWithNumber();
  });

  it("both doors ask the SAME question, and she answers yes in both spellings", async () => {

    const unitaria = await pool.query(
      `select public.fn_titular_apagado_a_pedido($1, $2, null) as apagado`,
      [ORG, `+${PHONE_DELIVERED}`],
    );
    expect((unitaria.rows[0] as { apagado: boolean }).apagado).toBe(true);

    const batch = await pool.query(
      `select public.fn_titulares_apagados_a_pedido($1, $2::text[]) as apagados`,
      [ORG, VARIANTS],
    );
    expect([...(batch.rows[0] as { apagados: string[] }).apagados].sort()).toEqual(
      [...VARIANTS].sort(),
    );
    expect(canonicalPhoneBR(`+${PHONE_DELIVERED}`)).toBe(`+${PHONE}`);
  });
});
