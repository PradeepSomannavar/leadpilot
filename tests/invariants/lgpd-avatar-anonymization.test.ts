import { afterAll, beforeAll, describe, expect, it } from "vitest";
import pg from "pg";

const container = process.env.TEST_DB_CONTAINER;
if (!container) {
  throw new Error("TEST_DB_CONTAINER not set — rode via `pnpm test:db` (scripts/test-db.sh)");
}

const PORT = Number(process.env.TEST_DB_PORT ?? 54329);
const pool = new pg.Pool({
  connectionString: `postgresql://postgres:postgres@127.0.0.1:${PORT}/postgres`,
  max: 2,
});

const ORG = "afa00000-0000-4000-8000-000000000001";
const ORGNEIGHBOR = "afa00000-0000-4000-8000-0000000000ff";
const REQ = "afa00000-0000-4000-8000-000000000002";


const pathAvatar = (contactId: string) => `${ORG}/avatars/${contactId}.jpg`;

async function createContactWithPhoto(id: string, phone: string, org = ORG): Promise<string> {
  await pool.query(
    `insert into contacts (id, organization_id, display_name, phone_number, avatar_storage_path, avatar_updated_at)
     values ($1, $2, 'Contato Com Foto', $3, $4, now())
     on conflict (id) do update set
       avatar_storage_path = excluded.avatar_storage_path,
       phone_number        = excluded.phone_number,
       is_anonymized       = false,
       anonymized_at       = null`,
    [id, org, phone, `${org}/avatars/${id}.jpg`],
  );
  return `${org}/avatars/${id}.jpg`;
}


async function anonymizeApp(contactId: string): Promise<void> {
  const { rows } = await pool.query<{ avatar_storage_path: string | null }>(
    `select avatar_storage_path from contacts where id = $1 and organization_id = $2`,
    [contactId, ORG],
  );
  const path = rows[0]?.avatar_storage_path ?? null;

  if (path) {


    await pool.query(
      `insert into storage_redaction_queue (organization_id, request_id, bucket, object_path)
       values ($1, $2, 'whatsapp-media', $3)
       on conflict (bucket, object_path) do nothing`,
      [ORG, REQ, path],
    );
    await pool.query(
      `update contacts set avatar_storage_path = null, avatar_updated_at = now()
       where id = $1 and organization_id = $2`,
      [contactId, ORG],
    );
  }

  await pool.query(`select fn_lgpd_cascade_redact_contact($1, $2, $3)`, [ORG, contactId, REQ]);
}

beforeAll(async () => {
  for (const [id, slug] of [
    [ORG, "avatar-lgpd-proof"],
    [ORGNEIGHBOR, "avatar-lgpd-vizinha"],
  ]) {
    await pool.query(
      `insert into organizations (id, slug, legal_name, display_name)
       values ($1, $2, 'Org de Prova', 'Org de Prova') on conflict (id) do nothing`,
      [id, slug],
    );
  }
  await pool.query(
    `insert into lgpd_requests (id, organization_id, request_type, source, scope, due_at)
     values ($1, $2, 'redact', 'manual', 'contact', now() + interval '15 days')
     on conflict (id) do nothing`,
    [REQ, ORG],
  );
});

afterAll(async () => {
  await pool.query(`delete from storage_redaction_queue where organization_id = any($1::uuid[])`, [
    [ORG, ORGNEIGHBOR],
  ]);
  await pool.query(`delete from contacts where organization_id = any($1::uuid[])`, [
    [ORG, ORGNEIGHBOR],
  ]);
  await pool.query(`delete from lgpd_requests where organization_id = $1`, [ORG]);
  await pool.query(`delete from organizations where id = any($1::uuid[])`, [[ORG, ORGNEIGHBOR]]);
  await pool.end();
});

describe("profile photo under LGPD anonymization", () => {
  it("cascade RPC drops the avatar path and queues the file", async () => {


    const id = "afa00000-0000-4000-8000-00000000000a";
    const path = await createContactWithPhoto(id, "+5511900000001");

    await pool.query(`select fn_lgpd_cascade_redact_contact($1, $2, $3)`, [ORG, id, REQ]);

    const { rows } = await pool.query<{ avatar_storage_path: string | null; is_anonymized: boolean }>(
      `select avatar_storage_path, is_anonymized from contacts where id = $1`,
      [id],
    );
    expect(rows[0]?.is_anonymized).toBe(true);
    expect(rows[0]?.avatar_storage_path).toBeNull();
    const queue = await pool.query<{ status: string }>(
      `select status from storage_redaction_queue where bucket = 'whatsapp-media' and object_path = $1`,
      [path],
    );
    expect(queue.rows[0]?.status).toBe("pending");
  });

  it("After anonymization, the contact leaves the cron scope — the face is not demoted", async () => {
    const id = "afa00000-0000-4000-8000-00000000000b";
    await createContactWithPhoto(id, "+5511900000002");

    await anonymizeApp(id);

    const { rows } = await pool.query<{ wa_identity: string | null; is_anonymized: boolean }>(
      `select wa_identity, is_anonymized from contacts where id = $1`,
      [id],
    );
    expect(rows[0]?.is_anonymized).toBe(true);
    expect(rows[0]?.wa_identity).toBeNull();


    const { rows: varridos } = await pool.query(
      `select id from contacts
        where wa_identity is not null
          and is_anonymized = false
          and (avatar_updated_at is null or avatar_updated_at < now() - interval '7 days')
          and id = $1`,
      [id],
    );
    expect(varridos).toHaveLength(0);
  });

  it("the queue rejects the same object twice — the idempotence belongs to the bank, not the app", async () => {
    const object = `${ORG}/avatars/duplicata-proposital.jpg`;
    await pool.query(
      `insert into storage_redaction_queue (organization_id, request_id, bucket, object_path)
       values ($1, $2, 'whatsapp-media', $3)`,
      [ORG, REQ, object],
    );


    await expect(
      pool.query(
        `insert into storage_redaction_queue (organization_id, request_id, bucket, object_path)
         values ($1, $2, 'whatsapp-media', $3)`,
        [ORG, REQ, object],
      ),
    ).rejects.toMatchObject({ code: "23505" });
  });

  it("anonymizing twice leaves ONE line in the queue, not two", async () => {
    const id = "afa00000-0000-4000-8000-00000000000c";
    const path = await createContactWithPhoto(id, "+5511900000003");

    await anonymizeApp(id);


    await anonymizeApp(id);

    const { rows } = await pool.query<{ n: string }>(
      `select count(*)::text as n from storage_redaction_queue
        where bucket = 'whatsapp-media' and object_path = $1`,
      [path],
    );
    expect(rows[0]?.n).toBe("1");
  });

  it("anonymizing contact from one organization does not queue the avatar from another", async () => {
    const target = "afa00000-0000-4000-8000-00000000000d";
    const neighbor = "afa00000-0000-4000-8000-00000000000e";
    await createContactWithPhoto(target, "+5511900000004");
    await createContactWithPhoto(neighbor, "+5511900000005", ORGNEIGHBOR);

    await anonymizeApp(target);

    const { rows } = await pool.query<{ avatar_storage_path: string | null; is_anonymized: boolean }>(
      `select avatar_storage_path, is_anonymized from contacts where id = $1`,
      [neighbor],
    );
    expect(rows[0]?.is_anonymized).toBe(false);
    expect(rows[0]?.avatar_storage_path).toBe(`${ORGNEIGHBOR}/avatars/${neighbor}.jpg`);

    const { rows: queue } = await pool.query(
      `select id from storage_redaction_queue where organization_id = $1`,
      [ORGNEIGHBOR],
    );
    expect(queue).toHaveLength(0);
  });

  it("the cron index is PARTIAL — one composed per organization is not useful for global scanning", async () => {
    const { rows } = await pool.query<{ indexdef: string }>(
      `select indexdef from pg_indexes
        where schemaname = 'public' and indexname = 'idx_contacts_avatar_refresh'`,
    );
    expect(rows).toHaveLength(1);
    const def = rows[0]!.indexdef;
    expect(def).toMatch(/\(avatar_updated_at/);
    expect(def).toMatch(/WHERE .*wa_identity IS NOT NULL/i);
    expect(def).toMatch(/is_anonymized = false/i);
    expect(def).not.toMatch(/\(organization_id/);
  });
});
