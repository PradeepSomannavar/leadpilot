import { readFileSync } from "node:fs";
import { join } from "node:path";

import { describe, expect, it } from "vitest";

const SQL = readFileSync(join(process.cwd(), "supabase/baseline.sql"), "utf8");
const ROWS = SQL.split("\n");

const START_OF_APPENDIX = ROWS.findIndex((l) => /^-- ---- .* \(migration \d+\) ----/.test(l));

describe("baseline.sql is re-applicable", () => {
  it("the instrument is alive: find the body, the appendix and the border", () => {


    expect(START_OF_APPENDIX, "fronteira corpo/apêndice não encontrada").toBeGreaterThan(1000);
    expect(ROWS.length, "baseline suspeitosamente curto").toBeGreaterThan(10_000);
    expect(
      (SQL.match(/^CREATE TABLE IF NOT EXISTS /gm) ?? []).length,
      "tabelas do corpo já eram guardadas — se isto zerar, o arquivo não é o que se pensa",
    ).toBeGreaterThan(30);
  });

  it("every CREATE INDEX of the body has IF NOT EXISTS", () => {
    const nus = ROWS.map((l, i) => ({ l, i }))
      .filter(({ l }) => /^CREATE (UNIQUE )?INDEX (?!IF NOT EXISTS)/.test(l))
      .map(({ l, i }) => `${i + 1}: ${l.slice(0, 70)}`);

    expect(nus, "CREATE INDEX sem IF NOT EXISTS: re-aplicar erra 'relation already exists'").toEqual(
      [],
    );
  });

  it("every ADD CONSTRAINT is within guard", () => {
    const withoutStores: string[] = [];
    for (let i = 0; i < ROWS.length; i++) {
      if (!/^\s+ADD CONSTRAINT /.test(ROWS[i] ?? "")) continue;
      const window = ROWS.slice(Math.max(0, i - 6), i).join("\n");
      if (!window.includes("DO $baseline_guard$ BEGIN")) {
        withoutStores.push(`${i + 1}: ${(ROWS[i] ?? "").trim().slice(0, 60)}`);
      }
    }
    expect(
      withoutStores,
      "ADD CONSTRAINT sem guarda: re-aplicar erra 'already exists' / 'multiple primary keys'",
    ).toEqual([]);
  });

  it("all `add constraint` of the APPENDIX is stored — and that's where the new schema comes in", () => {
    const withoutStores: string[] = [];
    for (let i = 0; i < ROWS.length; i++) {
      const m = (ROWS[i] ?? "").match(/^\s*add constraint\s+([A-Za-z0-9_]+)/);
      if (!m) continue;
      const name = m[1]!;
      const window = ROWS.slice(Math.max(0, i - 10), i).join("\n");
      const stored =

        new RegExp(`drop constraint if exists\\s+${name}\\b`, "i").test(window) ||

        /exception when duplicate_object/.test(ROWS.slice(i, i + 12).join("\n")) ||

        /from pg_constraint/.test(window) ||

        window.includes("DO $baseline_guard$ BEGIN");
      if (!stored) withoutStores.push(`${i + 1}: ${(ROWS[i] ?? "").trim().slice(0, 60)}`);
    }
    expect(
      withoutStores,
      "add constraint sem drop-if-exists nem guarda: o update.sh do clone erra 'already exists'",
    ).toEqual([]);
  });

  it("the entire CREATE POLICY is saved — and each zone with the shape it fits", () => {
    const problems: string[] = [];
    const rowOfFirstDrop = new Map<string, number>();
    for (let i = 0; i < ROWS.length; i++) {
      const d = (ROWS[i] ?? "").match(/drop policy if exists "?([^"\s]+)"?\s/i);
      const target = d?.[1]?.toLowerCase();
      if (target && !rowOfFirstDrop.has(target)) rowOfFirstDrop.set(target, i);
    }
    let savedInBody = 0;
    let savedInAppendix = 0;

    for (let i = 0; i < ROWS.length; i++) {
      const row = ROWS[i] ?? "";
      const m = row.match(/^(?:CREATE|create) POLICY "?([^"\s]+)"?/i) ?? row.match(/^create policy "([^"]+)"/);
      if (!m) continue;
      const name = m[1] ?? "";
      const window = ROWS.slice(Math.max(0, i - 4), i).join("\n");

      if (i < START_OF_APPENDIX) {

        if (window.includes("FROM pg_policy")) savedInBody++;
        else problems.push(`corpo ${i + 1}: "${name}" sem guarda IF NOT EXISTS`);
        if (window.includes("DROP POLICY IF EXISTS")) {
          problems.push(
            `corpo ${i + 1}: "${name}" usa drop+create — a janela apaga a policy se o update morrer no meio`,
          );
        }
      } else {
        const dropBefore = (rowOfFirstDrop.get(name.toLowerCase()) ?? Infinity) < i;
        if (dropBefore) savedInAppendix++;
        else problems.push(`apêndice ${i + 1}: "${name}" sem drop-if-exists — mudança de corpo não chega`);
      }
    }

    expect(problems).toEqual([]);

    expect(savedInBody, "policies guardadas no corpo").toBeGreaterThan(25);
    expect(savedInAppendix, "policies guardadas no apêndice").toBeGreaterThan(70);
  });
});
