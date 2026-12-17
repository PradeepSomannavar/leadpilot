import { readFileSync, readdirSync } from "node:fs";
import { join } from "node:path";

import { describe, expect, it } from "vitest";

const ROOT = join(__dirname, "..", "..", "supabase");
const MIGRATION = readdirSync(join(ROOT, "migrations")).find((f) =>
  /_0661_atendimento_conjunto_participantes\.sql$/.test(f),
);

function switchAtomica(sql: string): boolean {
  const block = /do \$conversations_select\$ begin([\s\S]*?)end \$conversations_select\$;/.exec(sql);
  if (!block) return false;
  const body = block[1] ?? "";
  const out = sql.replace(block[0], "");
  return (
    body.includes('drop policy if exists "conversations_select" on public.conversations;') &&
    body.includes('create policy "conversations_select" on public.conversations') &&
    !/create policy "conversations_select"/.test(out)
  );
}

describe("conversations_select: drop and create in the same DO block", () => {
  it("control: migration 0661 exists", () => {
    expect(MIGRATION).toBeDefined();
  });

  it("na migration 0661", () => {
    const sql = readFileSync(join(ROOT, "migrations", MIGRATION ?? ""), "utf8");
    expect(switchAtomica(sql)).toBe(true);
  });

  it("in the baseline (what update.sh applies)", () => {
    const sql = readFileSync(join(ROOT, "baseline.sql"), "utf8");
    expect(switchAtomica(sql)).toBe(true);
  });
});
