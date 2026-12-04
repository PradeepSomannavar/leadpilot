import pg from "pg";
import { afterAll, beforeAll, describe, expect, it } from "vitest";

import { GOV_MANAGER, GOV_ORG, seedGov } from "./gov-helpers";

const pool = new pg.Pool({
  connectionString: `postgresql://postgres:postgres@127.0.0.1:${process.env.TEST_DB_PORT ?? 54329}/postgres`,
  max: 5,
});

beforeAll(() => {
  seedGov();
});

afterAll(() => pool.end());

async function actor(user: string | null, sql: string, args: unknown[] = []) {
  const client = await pool.connect();
  try {
    await client.query("begin");
    await client.query(user ? "set local role authenticated" : "set local role anon");
    await client.query("select set_config('request.jwt.claims', $1, true)", [
      JSON.stringify({ sub: user, role: user ? "authenticated" : "anon", aal: "aal2" }),
    ]);
    const r = await client.query(sql, args);
    await client.query("commit");
    return r;
  } catch (e) {
    await client.query("rollback");
    throw e;
  } finally {
    client.release();
  }
}

function operate(org: string, action: string, tag: string, destination: string | null, color: string | null) {
  return actor(
    GOV_MANAGER,
    "select public.fn_vocabulario_de_tags_operar($1,$2,$3,$4,$5) as r",
    [org, action, tag, destination, color],
  );
}

type Return = {
  acao: string;
  alterou: boolean;
  juntou?: boolean;
  destino: string | null;
  regras: number;
};


async function vocabulary(org: string): Promise<{ tag: string; cor?: string; descricao?: string }[]> {
  const r = await pool.query("select settings -> 'tags' as tags from public.organizations where id = $1", [org]);
  return (r.rows[0]?.tags ?? []) as { tag: string; cor?: string; descricao?: string }[];
}


async function seedVocabulary(org: string, entries: unknown[]) {
  await pool.query(
    "update public.organizations set settings = jsonb_set(coalesce(settings, '{}'::jsonb), '{tags}', $2::jsonb) where id = $1",
    [org, JSON.stringify(entries)],
  );
}

describe("rename that joint saves the color and warns (issue #2801)", () => {
  it("source with color, destination without — the source color survives, and the response NOTICES that it joined", async () => {


    await seedVocabulary(GOV_ORG, [{ tag: "b" }, { tag: "a", cor: "#ab4aba" }]);

    const r = await operate(GOV_ORG, "renomear", "a", "b", null);
    const returnValue = r.rows[0].r as Return;

    expect(await vocabulary(GOV_ORG)).toEqual([{ tag: "b", cor: "#ab4aba" }]);
    expect(returnValue.juntou).toBe(true);
    expect(returnValue.alterou).toBe(true);
  });

  it("the same, with the source BEFORE the destination in the list — the result does not depend on the position", async () => {
    await seedVocabulary(GOV_ORG, [{ tag: "a", cor: "#ab4aba" }, { tag: "b" }]);

    const r = await operate(GOV_ORG, "renomear", "a", "b", null);
    expect(await vocabulary(GOV_ORG)).toEqual([{ tag: "b", cor: "#ab4aba" }]);
    expect((r.rows[0].r as Return).juntou).toBe(true);
  });

  it("BOTH with color: the one that already occupied the destination position remains (documented in the PR)", async () => {
    await seedVocabulary(GOV_ORG, [
      { tag: "b", cor: "#111111" },
      { tag: "a", cor: "#ab4aba" },
    ]);

    const r = await operate(GOV_ORG, "renomear", "a", "b", null);
    expect(await vocabulary(GOV_ORG)).toEqual([{ tag: "b", cor: "#111111" }]);
    expect((r.rows[0].r as Return).juntou).toBe(true);
  });

  it("`descricao` is metadata: it survives alongside the color, due to the same tiebreaker", async () => {
    await seedVocabulary(GOV_ORG, [{ tag: "b" }, { tag: "a", descricao: "cliente recorrente" }]);

    const r = await operate(GOV_ORG, "renomear", "a", "b", null);
    expect(await vocabulary(GOV_ORG)).toEqual([{ tag: "b", descricao: "cliente recorrente" }]);
    expect((r.rows[0].r as Return).juntou).toBe(true);
  });

  it("`juntar` for a destination that exists also joins and warns; the color of destiny is what remains", async () => {
    await seedVocabulary(GOV_ORG, [{ tag: "a" }, { tag: "b", cor: "#111111" }]);

    const r = await operate(GOV_ORG, "juntar", "a", "b", null);
    const returnValue = r.rows[0].r as Return;
    expect(await vocabulary(GOV_ORG)).toEqual([{ tag: "b", cor: "#111111" }]);
    expect(returnValue.juntou).toBe(true);
    expect(returnValue.alterou).toBe(true);
  });

  it("rename that does NOT join continues `juntou: false` and preserves the color", async () => {


    await seedVocabulary(GOV_ORG, [{ tag: "a", cor: "#ab4aba" }]);

    const r = await operate(GOV_ORG, "renomear", "a", "Promoção", null);
    const returnValue = r.rows[0].r as Return;
    expect(await vocabulary(GOV_ORG)).toEqual([{ tag: "Promoção", cor: "#ab4aba" }]);
    expect(returnValue.juntou).toBe(false);
    expect(returnValue.alterou).toBe(true);
  });

  it("delete is not join: `juntou: false` even to two entries with the same name", async () => {


    await seedVocabulary(GOV_ORG, [{ tag: "a", cor: "#ab4aba" }, { tag: "A" }]);

    const r = await operate(GOV_ORG, "excluir", "a", null, null);
    expect((r.rows[0].r as Return).juntou).toBe(false);
    expect(await vocabulary(GOV_ORG)).toEqual([]);
  });

  it("branch `definir_cor` (0336) continues to prefer metadata — the change did not affect it", async () => {
    await seedVocabulary(GOV_ORG, ["vip", { tag: "vip", cor: "#0091ff" }]);

    const r = await operate(GOV_ORG, "definir_cor", "vip", null, "#e54d2e");
    expect((r.rows[0].r as Return).alterou).toBe(true);
    expect(await vocabulary(GOV_ORG)).toEqual([{ tag: "vip", cor: "#e54d2e" }]);
  });
});
