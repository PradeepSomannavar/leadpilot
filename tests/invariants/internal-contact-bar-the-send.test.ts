import pg from "pg";
import { afterAll, beforeAll, describe, expect, it } from "vitest";

import { isLeadInHandoff } from "@/lib/agent-engine/agent/human-handoff";
import { readStopFlags } from "@/lib/agent-engine/guardrails/before-send";
import { isInternalContact } from "@/lib/contacts/internal-tags";


const PORT = process.env.TEST_DB_PORT ?? "54329";
const pool = new pg.Pool({
  connectionString: `postgres://postgres:postgres@127.0.0.1:${PORT}/postgres`,
  max: 2,
});

const ORG_INTERNAL = "dddddddd-2353-4000-8000-000000000101";
const ORG_COMMON = "dddddddd-2353-4000-8000-000000000102";


const CONTACTMISTA = "dddddddd-2353-4000-8000-000000000201";

const CONTACTALHEIO = "dddddddd-2353-4000-8000-000000000202";

const CONTACTFORADALISTA = "dddddddd-2353-4000-8000-000000000203";

const CONTACTBLOQUEADO = "dddddddd-2353-4000-8000-000000000204";


const LIST_INTERNAL = [" Interno ", "Team"];

beforeAll(async () => {
  await pool.query(
    `insert into public.organizations (id, slug, legal_name, display_name, settings)
       values ('${ORG_INTERNAL}', 'gov-inv-interno', 'Org Interna', 'Interna',
               '{"crm":{"internal_contact_tags":[" Interno ","Equipe"]}}'::jsonb),
              ('${ORG_COMMON}', 'gov-inv-comum', 'Org Comum', 'Comum', '{}'::jsonb)
       on conflict do nothing;
     insert into public.contacts (id, organization_id, display_name, tags, is_blocked)
       values ('${CONTACTMISTA}', '${ORG_INTERNAL}', 'Contato da equipe', array['  iNtErNo  '], false),
              ('${CONTACTALHEIO}', '${ORG_INTERNAL}', 'Cliente', array['cliente vip'], false),
              ('${CONTACTFORADALISTA}', '${ORG_COMMON}', 'Cliente da outra org', array['interno'], false),
              ('${CONTACTBLOQUEADO}', '${ORG_INTERNAL}', 'Bloqueado', array['cliente vip'], true)
       on conflict do nothing;`,
  );

  const { rows } = await pool.query<{ n: string }>(
    `select count(*)::text as n from public.organizations where id = $1`,
    [ORG_INTERNAL],
  );
  if (rows[0]?.n !== "1") {
    throw new Error(
      `o pool não está no banco que o setupFile preparou (porta ${PORT}): org de fixture ausente`,
    );
  }
});

afterAll(async () => {
  await pool.end();
});

async function labelsOf(contact: string): Promise<string[]> {
  const { rows } = await pool.query<{ tags: string[] | null }>(
    `select tags from public.contacts where id = $1`,
    [contact],
  );
  return rows[0]?.tags ?? [];
}

describe("isLeadInHandoff — the guard that the fixed worker send reads first", () => {
  it("the internal label bars the shift, and the ruler normalizes BOTH sides", async () => {


    await expect(isLeadInHandoff(pool, ORG_INTERNAL, CONTACTMISTA)).resolves.toBe(true);

    expect(isInternalContact(await labelsOf(CONTACTMISTA), LIST_INTERNAL)).toBe(true);
  });

  it("tag that is not on the list does not block anything (negative control)", async () => {
    await expect(isLeadInHandoff(pool, ORG_INTERNAL, CONTACTALHEIO)).resolves.toBe(false);
    expect(isInternalContact(await labelsOf(CONTACTALHEIO), LIST_INTERNAL)).toBe(false);
  });

  it("the list belongs to the ORGANIZATION: the same label does not apply to those who have not configured it", async () => {
    await expect(isLeadInHandoff(pool, ORG_COMMON, CONTACTFORADALISTA)).resolves.toBe(false);
  });
});

describe("readStopFlags — o gate `stop` da cadeia before_send", () => {
  it("the internal label for shipping, with the reason 'internal_contact'", async () => {
    await expect(readStopFlags(pool, ORG_INTERNAL, CONTACTMISTA)).resolves.toEqual({
      stopped: true,
      motivo: "contato_interno",
    });
  });

  it("the reason remains 'contact_blocked' when what stops is blocking", async () => {


    await expect(readStopFlags(pool, ORG_INTERNAL, CONTACTBLOQUEADO)).resolves.toEqual({
      stopped: true,
      motivo: "contato_bloqueado",
    });
  });

  it("unlisted label and unlisted organization do not stop shipping", async () => {
    await expect(readStopFlags(pool, ORG_INTERNAL, CONTACTALHEIO)).resolves.toEqual({
      stopped: false,
      motivo: null,
    });
    await expect(readStopFlags(pool, ORG_COMMON, CONTACTFORADALISTA)).resolves.toEqual({
      stopped: false,
      motivo: null,
    });
  });

  it("the ENCONTRO branch (command by a human) continues without the internal tag", async () => {
    await expect(readStopFlags(pool, ORG_INTERNAL, CONTACTMISTA, true)).resolves.toEqual({
      stopped: false,
      motivo: null,
    });
  });
});
