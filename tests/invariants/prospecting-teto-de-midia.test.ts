import pg from "pg";
import { afterAll, beforeAll, describe, expect, it } from "vitest";

import { outreachesWithMediaSince } from "@/lib/prospecting/midia-da-abordagem";
import {
  criarFixtureDeOfertas,
  limparFixtureDeOfertas,
  type FixtureDeOfertas,
} from "../support/prospeccao-ofertas-fixture";

if (!process.env.TEST_DB_CONTAINER) throw new Error("Esta prova exige o Postgres efêmero de test:db.");

const pool = new pg.Pool({
  host: "127.0.0.1",
  port: Number(process.env.TEST_DB_PORT ?? 54329),
  user: "postgres",
  password: "postgres",
  database: "postgres",
  max: 4,
  statement_timeout: 5000,
});

const ORG = "0a145810-0000-4000-8000-000000000001";
let f: FixtureDeOfertas;

const startOfDay = () => new Date(Date.now() - 60 * 60 * 1000);

async function firstBubble(set: string) {
  await pool.query(`update messages set ${set} where id=$1`, [f.historicalMessage]);
}
const count = (channel = f.channel, since = startOfDay()) =>
  outreachesWithMediaSince(pool, f.org, channel, since);

beforeAll(async () => {
  await pool.query(
    "insert into organizations(id,slug,legal_name,display_name) values($1,'teto-midia-qa','Teto QA','Teto QA')",
    [ORG],
  );
  f = await criarFixtureDeOfertas(pool, ORG);

  await pool.query("update prospecting_candidates set attempted_at=now() where id=$1", [f.candidate]);
});

afterAll(async () => {
  try {
    if (f) await limparFixtureDeOfertas(pool, f);
    await pool.query("delete from organizations where id=$1", [ORG]);
  } finally {
    await pool.end();
  }
});

describe("the ceiling count is what came out with this number, today", () => {
  it("text-only approach doesn't count", async () => {
    expect(await count()).toBe(0);
  });

  it.each(["image", "video", "document"])("approach with %s account", async (type) => {
    await firstBubble(`type='${type}', status='sent'`);
    expect(await count()).toBe(1);
  });

  it("the one that the platform refused (failed) does not count: it did not reach anyone", async () => {
    await firstBubble("type='image', status='failed'");
    expect(await count()).toBe(0);
  });

  it("another number doesn't count, nor does the approach from before the start of the day", async () => {
    await firstBubble("type='image', status='sent'");
    expect(await count("0a145810-0000-4000-8000-0000000000ff")).toBe(0);
    expect(await count(f.channel, new Date(Date.now() + 60 * 1000))).toBe(0);
  });
});
