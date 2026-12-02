import { execFileSync } from "node:child_process";

import { describe, expect, it } from "vitest";

const container = process.env.TEST_DB_CONTAINER;
if (!container) throw new Error("TEST_DB_CONTAINER not set — rode via `pnpm test:db`");
const containerName: string = container;

function psql(sql: string): string {
  return execFileSync(
    "docker",
    ["exec", "-i", containerName, "psql", "-U", "postgres", "-d", "postgres", "-tA", "-c", sql],
    { encoding: "utf8" },
  ).trim();
}

function published(): string[] {
  return psql(
    "select tablename from pg_publication_tables " +
      "where pubname='supabase_realtime' and schemaname='public' order by 1",
  )
    .split("\n")
    .map((s) => s.trim())
    .filter(Boolean);
}


function identityOfTable(table: string): string {
  return psql(`select relreplident from pg_class where oid = 'public.${table}'::regclass`);
}

describe("the internal note in realtime", () => {
  it("the probe sees the publication and the table (vacuity guard)", () => {
    expect(published().length).toBeGreaterThan(5);
    expect(psql("select to_regclass('public.conversation_notes') is not null")).toBe("t");
  });

  it("conversation_notes PUBLISHES — the colleague's INSERT has a place to go", () => {
    expect(published()).toContain("conversation_notes");
  });

  it("conversation_notes has FULL replica identity — DELETE brings conversation_id", () => {
    expect(
      identityOfTable("conversation_notes"),
      "replica identity de fábrica (d): o payload do DELETE só tem a chave primária, o " +
        "filtro por conversation_id não casa e a nota apagada fica na tela dos outros " +
        "até o F5. A migration 9247 liga `replica identity full`.",
    ).toBe("f");
  });

  it("telemetry remains out of publication (the gate has not been loosened)", () => {
    expect(published()).not.toContain("crm_lead_scores");
  });
});
