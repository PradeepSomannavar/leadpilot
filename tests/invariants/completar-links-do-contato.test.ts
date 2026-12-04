import { afterAll, beforeAll, describe, expect, it } from "vitest";
import pg from "pg";

import { completarLinksDoContato } from "@/lib/prospecting/links-do-candidato";

const container = process.env.TEST_DB_CONTAINER;
if (!container) {
  throw new Error("TEST_DB_CONTAINER not set — rode via `pnpm test:db` (scripts/test-db.sh)");
}

const PORT = Number(process.env.TEST_DB_PORT ?? 54329);
const pool = new pg.Pool({
  connectionString: `postgresql://postgres:postgres@127.0.0.1:${PORT}/postgres`,
  max: 3,
});

const ORG = "e26a0000-0000-4000-8000-000000000001";
const ORGOTHER = "e26a0000-0000-4000-8000-000000000002";
const SITE = "https://candidato.example.com/";
const INSTAGRAM = "https://www.instagram.com/candidato/";

let db: pg.PoolClient;

beforeAll(async () => {
  for (const [id, slug] of [
    [ORG, "org-links-contato-1"],
    [ORGOTHER, "org-links-contato-2"],
  ] as const) {
    await pool.query(
      `insert into organizations (id, slug, legal_name, display_name)
       values ($1, $2, 'Links LTDA', 'Links') on conflict (id) do nothing`,
      [id, slug],
    );
  }
  db = await pool.connect();
});

afterAll(async () => {
  db?.release();
  await pool.end();
});

async function createContact(
  org: string,
  fields: {
    custom_fields?: Record<string, unknown>;
    anonimizado?: boolean;
    mescladoEm?: string;
  } = {},
): Promise<string> {
  const anonymized = fields.anonimizado === true;
  const { rows } = await pool.query<{ id: string }>(
    `insert into contacts (organization_id, display_name, source, custom_fields, is_anonymized, anonymized_at, is_merged_into)
     values ($1, 'Contato da prova', 'manual', $2::jsonb, $3, $4, $5)
     returning id`,
    [
      org,
      JSON.stringify(fields.custom_fields ?? {}),
      anonymized,
      anonymized ? new Date() : null,
      fields.mescladoEm ?? null,
    ],
  );
  return rows[0]!.id;
}

async function readContact(id: string): Promise<{
  custom_fields: Record<string, unknown>;
  updated_at: Date;
}> {
  const { rows } = await pool.query<{ custom_fields: Record<string, unknown>; updated_at: Date }>(
    "select custom_fields, updated_at from contacts where id = $1",
    [id],
  );
  return rows[0]!;
}

describe("completeContactLinks: what the person typed is not lost", () => {
  it("(a) key that the person entered is preserved; what's missing comes in", async () => {
    const typed = "https://pessoa.example.com/perfil";
    const id = await createContact(ORG, { custom_fields: { link_instagram: typed } });

    const stored = await completarLinksDoContato(db, ORG, id, {
      instagram: INSTAGRAM,
      site: SITE,
    });

    expect(stored).toBe(true);
    const cf = (await readContact(id)).custom_fields;
    expect(cf.link_instagram).toBe(typed);
    expect(cf.link_site).toBe(SITE);
  });

  it("(b) missing key is added to contact without fields", async () => {
    const id = await createContact(ORG, { custom_fields: {} });

    const stored = await completarLinksDoContato(db, ORG, id, { site: SITE });

    expect(stored).toBe(true);
    expect((await readContact(id)).custom_fields).toEqual({ link_site: SITE });
  });

  it("(f) fields that are not link_* remain as they were, including link_ which is not ours", async () => {
    const id = await createContact(ORG, {
      custom_fields: {
        campo_x: "valor",
        nota: "ligar na terça",
        link_personalizado: "não é um tipo nosso",
      },
    });

    await completarLinksDoContato(db, ORG, id, { instagram: INSTAGRAM });

    const cf = (await readContact(id)).custom_fields;
    expect(cf.campo_x).toBe("valor");
    expect(cf.nota).toBe("ligar na terça");
    expect(cf.link_personalizado).toBe("não é um tipo nosso");
    expect(cf.link_instagram).toBe(INSTAGRAM);
  });
});

describe("completeLinksDoContato: round without anything new does not write", () => {
  it("(c) second round, with the same links, does not change updated_at", async () => {
    const id = await createContact(ORG, { custom_fields: {} });
    await completarLinksDoContato(db, ORG, id, { site: SITE });
    const before = await readContact(id);

    const recordedOfNew = await completarLinksDoContato(db, ORG, id, { site: SITE });

    expect(recordedOfNew).toBe(false);
    expect((await readContact(id)).updated_at).toEqual(before.updated_at);
  });

  it("(c2) link that the person entered with ANOTHER value: the next round does not write either", async () => {
    const id = await createContact(ORG, {
      custom_fields: { link_instagram: "https://pessoa.example.com/perfil" },
    });
    await completarLinksDoContato(db, ORG, id, { instagram: INSTAGRAM, site: SITE });
    const before = await readContact(id);

    const recordedOfNew = await completarLinksDoContato(db, ORG, id, {
      instagram: INSTAGRAM,
      site: SITE,
    });

    expect(recordedOfNew).toBe(false);
    expect((await readContact(id)).updated_at).toEqual(before.updated_at);
  });
});

describe("completeContactLinks: what is not within reach remains untouched", () => {
  it("(d) anonymized contact is not touched", async () => {
    const id = await createContact(ORG, { custom_fields: {}, anonimizado: true });

    const stored = await completarLinksDoContato(db, ORG, id, { site: SITE });

    expect(stored).toBe(false);
    expect((await readContact(id)).custom_fields).toEqual({});
  });

  it("(e) contact from ANOTHER organization is not touched, even with the right id", async () => {
    const id = await createContact(ORGOTHER, { custom_fields: {} });

    const stored = await completarLinksDoContato(db, ORG, id, { site: SITE });

    expect(stored).toBe(false);
    expect((await readContact(id)).custom_fields).toEqual({});
  });

  it("(g) contact MERGED into another in the same organization is not touched", async () => {
    const destination = await createContact(ORG, { custom_fields: {} });
    const id = await createContact(ORG, { custom_fields: {}, mescladoEm: destination });

    const stored = await completarLinksDoContato(db, ORG, id, { site: SITE });

    expect(stored).toBe(false);
    expect((await readContact(id)).custom_fields).toEqual({});
  });
});
