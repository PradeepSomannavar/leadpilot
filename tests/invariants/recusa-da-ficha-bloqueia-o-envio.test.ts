import { afterAll, beforeAll, describe, expect, it } from "vitest";
import pg from "pg";

import { patchContactHandler } from "@/app/api/v1/contacts/_handler";
import type { HandlerCtx } from "@/lib/api/handlers/types";
import { checarGuardasDeContato } from "@/lib/automation/guarda-do-contato";
import { buildContext } from "@/lib/automation/engine";
import type { EventRow } from "@/lib/event-log/dispatcher";
import { buildContactConsentDenial } from "@/lib/webhooks/respondi";

import { pgComoSupabase } from "../pg-como-supabase";

const container = process.env.TEST_DB_CONTAINER;
if (!container) {
  throw new Error("TEST_DB_CONTAINER not set — rode via `pnpm test:db` (scripts/test-db.sh)");
}

const PORT = Number(process.env.TEST_DB_PORT ?? 54329);
const pool = new pg.Pool({ connectionString: `postgresql://postgres:postgres@127.0.0.1:${PORT}/postgres`, max: 3 });
const db = pgComoSupabase(pool);

const ORG = "f2ec0000-0000-4000-8000-000000000001";
const ORG_B = "f2ec0000-0000-4000-8000-000000000002";
const USER = "f2ec0000-0000-4000-8000-0000000000a1";

function ctx(org: string): HandlerCtx {
  return { organization_id: org, actor: { type: "user", id: USER }, requestId: "req-f2" };
}

async function createContact(org: string, consent?: Record<string, unknown>): Promise<string> {
  const { rows } = await pool.query<{ id: string }>(
    `insert into contacts (organization_id, display_name, source, phone_number${consent ? ", consent" : ""})
     values ($1, 'Alvo da recusa', 'manual', '+55119' || lpad((floor(random() * 1e7))::int::text, 8, '0')${consent ? ", $2" : ""})
     returning id`,
    consent ? [org, JSON.stringify(consent)] : [org],
  );
  return rows[0]!.id;
}


async function storesOfEngine(org: string, contact: string) {
  const row = {
    id: "evt-f2",
    organization_id: org,
    event_type: "contact.updated",
    entity_kind: "contact",
    entity_id: contact,
    payload: {},
    metadata: {},
    consumed_by: [],
    attempts: 0,
  } as EventRow;
  const context = await buildContext(db, row);
  return checarGuardasDeContato({ context } as never);
}

beforeAll(async () => {
  await pool.query(
    `insert into organizations (id, slug, legal_name, display_name) values
       ($1, 'org-f2-a', 'Recusa F2 A', 'F2 A'), ($2, 'org-f2-b', 'Recusa F2 B', 'F2 B')
     on conflict (id) do nothing`,
    [ORG, ORG_B],
  );
});

afterAll(async () => {
  await pool.query("delete from organizations where id in ($1, $2)", [ORG, ORG_B]);
  await pool.end();
});

describe("the refusal recorded by the form blocks the sending", () => {
  it("the plug revokes (`granted: false`): the motor mounts the contact and the guard refuses with `consent_declined`", async () => {
    const id = await createContact(ORG, { marketing: { granted: true, granted_at: "2026-01-01T00:00:00Z" } });
    expect((await storesOfEngine(ORG, id)).ok, "controle: antes da revogação, a guarda deixa passar").toBe(true);

    await patchContactHandler(db, ctx(ORG), id, { consent: { marketing: { granted: false, granted_at: null } } } as never);

    expect(await storesOfEngine(ORG, id)).toEqual({ ok: false, reason: "consent_declined" });
  });

  it("refusal of capture (`declined_at`, the format of `buildContactConsentDenial`) continues to block", async () => {
    const id = await createContact(ORG);
    await pool.query("update contacts set consent = $1 where id = $2 and organization_id = $3", [
      JSON.stringify(buildContactConsentDenial("form-teste")),
      id,
      ORG,
    ]);
    expect(await storesOfEngine(ORG, id)).toEqual({ ok: false, reason: "consent_declined" });
  });

  it("what is NOT refusal: the column default (no one asked) and `granted: null` let it pass", async () => {
    const padrao = await createContact(ORG);
    expect((await storesOfEngine(ORG, padrao)).ok).toBe(true);

    const nulo = await createContact(ORG, { marketing: { granted: null, granted_at: null } });
    expect((await storesOfEngine(ORG, nulo)).ok).toBe(true);
  });

  it("the token grants again (`granted: true`) after revoking: the guard lets it pass again", async () => {
    const id = await createContact(ORG, { marketing: { granted: false, granted_at: null } });
    expect((await storesOfEngine(ORG, id)).ok).toBe(false);
    await patchContactHandler(db, ctx(ORG), id, {
      consent: { marketing: { granted: true, granted_at: "2026-11-09T00:00:00Z" } },
    } as never);
    expect((await storesOfEngine(ORG, id)).ok).toBe(true);
  });

  it("isolation between two companies: the motor of A does not mount the contact of B, and the revocation in B does not touch A", async () => {
    const ofB = await createContact(ORG_B, { marketing: { granted: false } });
    expect(await storesOfEngine(ORG, ofB)).toEqual({ ok: false, reason: "no_contact" });

    const ofValue = await createContact(ORG, { marketing: { granted: true } });
    await patchContactHandler(db, ctx(ORG_B), ofValue, { consent: { marketing: { granted: false } } } as never).catch(() => null);
    expect((await storesOfEngine(ORG, ofValue)).ok, "a ficha de B não alcança o contato de A").toBe(true);
  });
});
