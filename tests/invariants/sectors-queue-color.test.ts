import { afterAll, beforeAll, beforeEach, describe, expect, it } from "vitest";
import { Pool } from "pg";

import { queueColorSchema } from "@/lib/schemas/routing";
import { seedGov, GOV_ORG as org } from "./gov-helpers";

const pool = new Pool({


  connectionString: `postgresql://postgres:${process.env.TEST_DB_PASSWORD ?? "postgres"}@127.0.0.1:${process.env.TEST_DB_PORT}/postgres`,
  max: 3,
});
const query = (text: string, args: unknown[] = []) => pool.query(text, args);

let sequence = 0;
async function createSetor(color: string | null): Promise<string> {
  sequence += 1;
  const r = await query(
    "insert into attendant_sectors(organization_id,name,color) values($1,$2,$3) returning id",
    [org, `Fila ${sequence}`, color],
  );
  return r.rows[0].id as string;
}

beforeAll(async () => {
  seedGov();
  await query("delete from attendant_sectors where organization_id = $1", [org]);
});
afterAll(async () => {
  await query("delete from attendant_sectors where organization_id = $1", [org]);
  await pool.end();
});
beforeEach(async () => {
  await query("delete from attendant_sectors where organization_id = $1", [org]);
});

describe("queue color (9084)", () => {
  it("the column exists, it is text and the CHECK is there (with positive control in the same place)", async () => {
    const column = await query(
      `select data_type, is_nullable from information_schema.columns
        where table_schema='public' and table_name='attendant_sectors' and column_name='color'`,
    );
    expect(column.rows).toHaveLength(1);
    expect(column.rows[0]).toMatchObject({ data_type: "text", is_nullable: "YES" });

    const check = await query(
      `select pg_get_constraintdef(c.oid) as def
         from pg_constraint c
         join pg_class t on t.oid = c.conrelid
        where t.relname = 'attendant_sectors' and c.contype = 'c'
          and pg_get_constraintdef(c.oid) like '%color%'`,
    );
    expect(check.rows).toHaveLength(1);
    expect(check.rows[0].def).toMatch(/\^#\[0-9a-fA-F\]\{6\}\$/);
  });

  it("#rrggbb is lowercase and uppercase; null enters (queue without color)", async () => {
    await expect(createSetor("#00655a")).resolves.toBeTypeOf("string");
    await expect(createSetor("#3E63DD")).resolves.toBeTypeOf("string");
    await expect(createSetor(null)).resolves.toBeTypeOf("string");
  });

  it("out of format is rejected by CHECK — Zod's second port", async () => {
    for (const invalido of ["azul", "#abc", "#00655g", "00655a", "#00655aa", " #00655a", "#00655a "]) {
      await expect(createSetor(invalido), `cor "${invalido}"`).rejects.toMatchObject({
        code: "23514",
      });
    }
    const left = await query(
      "select count(*)::int n from attendant_sectors where organization_id=$1 and color is not null",
      [org],
    );
    expect(left.rows[0].n).toBe(0);
  });

  it("the color is PER row and does not bleed onto the neighbors", async () => {
    const pintada = await createSetor("#ab4aba");
    const withoutColor = await createSetor(null);
    const read = await query(
      "select id, color from attendant_sectors where id = any($1) order by id",
      [[pintada, withoutColor]],
    );
    const byId = new Map(read.rows.map((r) => [r.id as string, r.color]));
    expect(byId.get(pintada)).toBe("#ab4aba");
    expect(byId.get(withoutColor)).toBeNull();
  });

  it("Zod and CHECK agree, spelling for spelling", async () => {
    const matriz: Array<string | null> = [
      "#00655a",
      "#3E63DD",
      "#000000",
      "#abcdef",
      null,
      "#abc",
      "#00655g",
      "00655a",
      "#00655aa",
      " #00655a",
      "#00655a ",
      "azul",
      "",
      "##00655a",
    ];

    for (const grafia of matriz) {
      const acceptInZod = queueColorSchema.safeParse(grafia).success;
      let acceptInDatabase = true;
      try {
        await createSetor(grafia);
      } catch {
        acceptInDatabase = false;
      }
      expect(acceptInDatabase, `grafia ${JSON.stringify(grafia)}`).toBe(acceptInZod);
    }
  });
});
