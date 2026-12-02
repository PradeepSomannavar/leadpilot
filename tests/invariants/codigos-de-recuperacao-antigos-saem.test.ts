import { readFileSync, readdirSync } from "node:fs";
import { join } from "node:path";

import { describe, expect, it } from "vitest";

import { sql } from "./psql-transporte";

const ROOT = process.cwd();
const BRAND = "-- ---- códigos de recuperação na forma antiga saem (migration 0759) ----";

function blockOfBaseline(): string | null {
  const text = readFileSync(join(ROOT, "supabase", "baseline.sql"), "utf8");
  const start = text.indexOf(BRAND);
  if (start === -1) return null;
  const rest = text.slice(start + BRAND.length);
  const end = rest.indexOf("\n-- ---- ");
  return rest.slice(0, end === -1 ? undefined : end);
}

function migration(): string {
  const dir = join(ROOT, "supabase", "migrations");
  const name = readdirSync(dir).find((f) => /_0759_codigos_de_recuperacao_antigos_saem\.sql$/.test(f));
  if (!name) throw new Error("a migration 0759 sumiu de supabase/migrations — o instrumento perdeu o alvo");
  return readFileSync(join(dir, name), "utf8");
}

const USER = "dddd0759-0000-4000-8000-000000000001";
const NEW = `'\\x${"ab".repeat(32)}'`;
const NEW_USED = `'\\x${"cd".repeat(32)}'`;


const OLD = `convert_to('{"type":"Buffer","data":[160,13,118,100,110,186,145,176,87,132,21,84,213,200,51,79,73,141,197,146,237,116,75,206,64,79,33,254,39,28,211,110]}', 'UTF8')`;
const OLD_USED = `convert_to('{"type":"Buffer","data":[128,8,15,241,111,71,205,144,235,125,54,61,219,69,188,74,181,47,32,229,247,230,176,83,114,250,182,248,232,6,242,252]}', 'UTF8')`;

function apply(block: string, times: number): string {
  const output = sql(`
    begin;
    insert into auth.users (id, email) values ('${USER}', 'inv-0759@invariant.test') on conflict do nothing;
    delete from public.user_recovery_codes where user_id = '${USER}';
    insert into public.user_recovery_codes (user_id, code_hash, used_at) values
      ('${USER}', ${OLD}, null),
      ('${USER}', ${OLD_USED}, now()),
      ('${USER}', ${NEW}::bytea, null),
      ('${USER}', ${NEW_USED}::bytea, now());
    ${Array.from({ length: times }, () => block).join("\n")}
    select 'RESTOU=' || coalesce(string_agg(octet_length(code_hash)::text || ':' || (used_at is not null)::text, ','
                    order by encode(code_hash, 'hex')), '')
      from public.user_recovery_codes where user_id = '${USER}';
    rollback;`);
  const row = output.split("\n").find((l) => l.startsWith("RESTOU="));
  if (row === undefined) throw new Error(`sem a linha RESTOU= na saída do psql:\n${output}`);
  return row.slice("RESTOU=".length);
}

describe("0759 — old recovery codes go out, new ones stay", () => {
  it("CONTROL: without the block, the four are there (the seed produces both shapes)", () => {
    expect(apply("", 0)).toBe("141:true,141:false,32:false,32:true");
  });

  it("the baseline appendix only deletes the old form", () => {
    const block = blockOfBaseline();
    expect(block, "não achei o bloco da 0759 no baseline.sql — o instrumento perdeu o alvo").not.toBeNull();
    expect(apply(block ?? "", 1)).toBe("32:false,32:true");
  });

  it("re-applying the appendix three times (three update.sh) does not delete new code", () => {
    expect(apply(blockOfBaseline() ?? "", 3)).toBe("32:false,32:true");
  });

  it("migration does the same as the appendix, and is also idempotent", () => {
    expect(apply(migration(), 2)).toBe("32:false,32:true");
  });
});
