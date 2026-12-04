import { afterAll, beforeAll, describe, expect, it } from "vitest";
import pg from "pg";

import { dispensarParDeContatos } from "@/lib/contacts/dispensar-par";

const container = process.env.TEST_DB_CONTAINER;
if (!container) {
  throw new Error("TEST_DB_CONTAINER not set — rode via `pnpm test:db` (scripts/test-db.sh)");
}

const PORT = Number(process.env.TEST_DB_PORT ?? 54329);
const pool = new pg.Pool({
  connectionString: `postgresql://postgres:postgres@127.0.0.1:${PORT}/postgres`,
  max: 4,
});

const ORG = "e31a0000-0000-4000-8000-000000000001";
const ORGOTHER = "e31a0000-0000-4000-8000-000000000002";
const USER = "e31a0000-0000-4000-8000-0000000000aa";

beforeAll(async () => {
  for (const [id, slug] of [
    [ORG, "org-dispensa-par-1"],
    [ORGOTHER, "org-dispensa-par-2"],
  ] as const) {
    await pool.query(
      `insert into organizations (id, slug, legal_name, display_name)
       values ($1, $2, 'Dispensa LTDA', 'Dispensa') on conflict (id) do nothing`,
      [id, slug],
    );
  }
});

afterAll(async () => {
  await pool.end();
});


async function createContact(
  org: string,
  fields: { nome?: string; telefone?: string; mescladoEm?: string; anonimizado?: boolean } = {},
): Promise<string> {
  const anonymized = fields.anonimizado === true;
  const { rows } = await pool.query<{ id: string }>(
    `insert into contacts (organization_id, display_name, source, phone_number, is_merged_into, is_anonymized, anonymized_at)
     values ($1, $2, 'manual', $3, $4, $5, $6)
     returning id`,
    [
      org,
      fields.nome ?? "Ficha da prova",
      fields.telefone ?? null,
      fields.mescladoEm ?? null,
      anonymized,
      anonymized ? new Date() : null,
    ],
  );
  return rows[0]!.id;
}


async function countDispensas(a: string, b: string): Promise<number> {
  const sorted = [a, b].sort();
  const { rows } = await pool.query<{ n: string }>(
    `select count(*)::text as n from merge_queue
      where status = 'discarded' and reason = 'nao_sao_a_mesma' and candidates = $1::uuid[]`,
    [sorted],
  );
  return Number(rows[0]!.n);
}

function dismiss(org: string, a: string, b: string) {
  return dispensarParDeContatos(pool, { organizationId: org, contactIds: [a, b], userId: USER });
}

describe("dismissParDeContatos: records one dismissal per pair", () => {
  it("(a) dismiss creates 1 line discarded/nao_sao_a_mesma, with the ids in ascending order", async () => {
    const a = await createContact(ORG, { nome: "Clínica Santos" });
    const b = await createContact(ORG, { nome: "Santos Clínica" });


    const r = await dismiss(ORG, b, a);

    const expected = [a, b].sort();
    expect(r).toEqual({ ok: true, criada: true, candidatos: expected });
    expect(await countDispensas(a, b)).toBe(1);
  });

  it("(b) dismiss again, and with the pair reversed, does not record second line", async () => {

    const a = await createContact(ORG, { nome: "Padaria Sol" });
    const b = await createContact(ORG, { nome: "Sol Padaria" });
    await dismiss(ORG, a, b);

    const of_new = await dismiss(ORG, a, b);
    const invertido = await dismiss(ORG, b, a);

    expect(of_new).toMatchObject({ ok: true, criada: false });
    expect(invertido).toMatchObject({ ok: true, criada: false });
    expect(await countDispensas(a, b)).toBe(1);
  });

  it("(c) 5 COMPETITION calls from the same pair record exactly 1 line", async () => {


    const a = await createContact(ORG, { nome: "Gráfica Norte" });
    const b = await createContact(ORG, { nome: "Norte Gráfica" });

    const results = await Promise.all([
      dismiss(ORG, a, b),
      dismiss(ORG, b, a),
      dismiss(ORG, a, b),
      dismiss(ORG, b, a),
      dismiss(ORG, a, b),
    ]);

    expect(results.every((r) => r.ok)).toBe(true);
    expect(results.filter((r) => r.ok && r.criada)).toHaveLength(1);
    expect(await countDispensas(a, b)).toBe(1);
  });
});

describe("dismissParDeContatos: the boundary is the organization of the session", () => {
  it("(d) organization A dispensing tokens from organization B → not_found, and no line", async () => {


    const ofB = await createContact(ORGOTHER, { nome: "Loja Vizinha" });
    const bOfB = await createContact(ORGOTHER, { nome: "Vizinha Loja" });

    const r = await dismiss(ORG, ofB, bOfB);

    expect(r).toEqual({ ok: false, motivo: "nao_encontrado" });
    expect(await countDispensas(ofB, bOfB)).toBe(0);
  });
});

describe("dismissParDeContatos: only live records, and only pairs that have a name", () => {
  it("(e) merged or anonymized record → not_found", async () => {


    const live = await createContact(ORG, { nome: "Viva" });
    const other = await createContact(ORG, { nome: "Other" });
    const lapide = await createContact(ORG, { nome: "Lápide", mescladoEm: live });
    const anonymous = await createContact(ORG, { nome: "Anônima", anonimizado: true });

    expect(await dismiss(ORG, lapide, other)).toEqual({ ok: false, motivo: "nao_encontrado" });
    expect(await dismiss(ORG, anonymous, other)).toEqual({ ok: false, motivo: "nao_encontrado" });
    expect(await countDispensas(lapide, other)).toBe(0);
    expect(await countDispensas(anonymous, other)).toBe(0);
  });

  it("(f) pair with the same telephone number (spelling with and without the ninth digit) → strong_pair, 0 lines", async () => {

    const a = await createContact(ORG, { nome: "Mesmo Número", telefone: "+553198966398" });
    const b = await createContact(ORG, { nome: "Mesmo Número Dois", telefone: "+5531998966398" });

    const r = await dismiss(ORG, a, b);

    expect(r).toEqual({ ok: false, motivo: "par_forte" });
    expect(await countDispensas(a, b)).toBe(0);
  });
});
