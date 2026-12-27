import { mkdtempSync, readFileSync, rmSync, writeFileSync } from "node:fs";
import { tmpdir } from "node:os";
import { join } from "node:path";

import { afterAll, describe, expect, it } from "vitest";

import { LEAD_CAPTURE_OUTCOMES } from "@/lib/schemas/lead-captures";

const ROOT = join(__dirname, "..", "..");


const CREATES_TABLE =
  /create\s+table\s+(?:if\s+not\s+exists\s+)?public\.webhook_lead_captures\s*\(/gi;


const ADDS_CONSTRAINT =
  /alter\s+table\s+(?:if\s+exists\s+)?public\.webhook_lead_captures\s+add\s+constraint\s+webhook_lead_captures_outcome_check/gi;

function withoutProse(sql: string): string {
  return sql.replace(/^[ \t]*--.*$/gm, "");
}


function lastIndex(text: string, pattern: RegExp): number {
  let find = -1;
  for (const m of text.matchAll(pattern)) find = m.index ?? find;
  return find;
}

function valuesDoCheck(path = join(ROOT, "supabase", "baseline.sql")): string[] {
  const baseline = withoutProse(readFileSync(path, "utf8"));



  const table = lastIndex(baseline, CREATES_TABLE);
  let inline = -1;
  if (table !== -1) {
    const closes = baseline.indexOf("\n);", table);
    const body = baseline.slice(table, closes === -1 ? undefined : closes);
    const inBody = body.lastIndexOf("check (outcome in (");
    if (inBody !== -1) inline = table + inBody;
  }


  const constraint = lastIndex(baseline, ADDS_CONSTRAINT);

  const start = Math.max(inline, constraint);
  expect(
    start,
    "o baseline não define o CHECK de webhook_lead_captures.outcome",
  ).toBeGreaterThan(-1);


  const excerpt = baseline.slice(start, start + 400);
  const end = excerpt.indexOf(")");
  return [...excerpt.slice(0, end).matchAll(/'([a-z_]+)'/g)].map((m) => m[1]!);
}

describe("the outcome vocabulary is one (#2316, migration 0683)", () => {
  it("control: the fence found both sides", () => {
    expect(LEAD_CAPTURE_OUTCOMES.length).toBeGreaterThanOrEqual(3);
    expect(valuesDoCheck().length).toBeGreaterThanOrEqual(3);
  });

  it("⭐ the bank accepts ALL outcomes that the route can record", () => {
    const database = new Set(valuesDoCheck());
    const missing = LEAD_CAPTURE_OUTCOMES.filter((d) => !database.has(d));
    expect(
      missing,
      `o CHECK da coluna não conhece ${missing.join(", ")} — a rota grava um valor que o banco recusa`,
    ).toEqual([]);
  });

  it("⭐ and the screen does not know an outcome that the bank does not have", () => {
    const ofScreen = new Set<string>(LEAD_CAPTURE_OUTCOMES);
    const sobrando = valuesDoCheck().filter((d) => !ofScreen.has(d));
    expect(
      sobrando,
      `o CHECK aceita ${sobrando.join(", ")}, que a tela não sabe mostrar`,
    ).toEqual([]);
  });

  it("`atualizado` is on both sides — it was the migration that took the bridge out of the picture", () => {


    expect(valuesDoCheck()).toContain("atualizado");
    expect(LEAD_CAPTURE_OUTCOMES).toContain("atualizado");
  });

  it("there is no CHECK bridge back at `registrarCaptacao`", () => {
    const source = readFileSync(join(ROOT, "lib", "webhooks", "lead-capture.ts"), "utf8");
    expect(
      source.includes("23514"),
      "a ponte do CHECK voltou ao módulo: o banco e o vocabulário divergiram de novo",
    ).toBe(false);
  });
});

describe("fence reads the right table no matter what happens at the end of the file (#3826)", () => {
  const folder = mkdtempSync(join(tmpdir(), "cerca-do-desfecho-"));

  afterAll(() => {
    rmSync(folder, { recursive: true, force: true });
  });


  const TABLE_OF_CAPTURE = `create table if not exists public.webhook_lead_captures (
  id uuid primary key default gen_random_uuid(),
  source_name text not null,
  outcome text not null
    check (outcome in ('criado', 'duplicado', 'recusado')),
  reject_reason text
);
`;


  const APPENDIX_OF_CONSTRAINT = `do $$
begin
  alter table public.webhook_lead_captures
    drop constraint if exists webhook_lead_captures_outcome_check;
  alter table public.webhook_lead_captures
    add constraint webhook_lead_captures_outcome_check
    check (outcome = any (array['criado'::text, 'duplicado'::text, 'recusado'::text,
                                'atualizado'::text]));
end $$;
`;

  let n = 0;

  function read(...pieces: string[]): string[] {
    const file = join(folder, `baseline-${++n}.sql`);
    writeFileSync(file, pieces.join("\n"));
    return valuesDoCheck(file);
  }


  const EXPECTED = ["criado", "duplicado", "recusado", "atualizado"];

  it("control: the synthetic fixture has both forms, and the last one wins", () => {
    expect(read(TABLE_OF_CAPTURE, APPENDIX_OF_CONSTRAINT)).toEqual(EXPECTED);
  });

  it("only the inline form (newly created dump) is read from the block of this table", () => {


    expect(read(TABLE_OF_CAPTURE)).toEqual(["criado", "duplicado", "recusado"]);
  });

  it("CHECKING `outcome` from ANOTHER table, at the end of the file, does not change the reading", () => {
    const otherTable = `create table if not exists public.ai_router_decisions (
  id uuid primary key default gen_random_uuid(),
  outcome text not null
    check (outcome in ('classified', 'sticky', 'fallback', 'no_match'))
);
`;
    const readLocal = read(TABLE_OF_CAPTURE, APPENDIX_OF_CONSTRAINT, otherTable);
    expect(readLocal, "a cerca leu o CHECK de outra tabela — a âncora escorregou").toEqual(
      EXPECTED,
    );
    expect(readLocal).not.toContain("classified");
  });

  it("CHECK of `outcome` from another table in `= any (array[…])` also does not change", () => {
    const otherTable = `create table if not exists public.followup_runs (
  id uuid primary key default gen_random_uuid(),
  outcome text not null
    check (outcome = any (array['enviado'::text, 'pulado'::text]))
);
`;
    expect(read(TABLE_OF_CAPTURE, APPENDIX_OF_CONSTRAINT, otherTable)).toEqual(EXPECTED);
  });

  it("appendix prose that CITES the old constraint does not change the reading", () => {
    const prose = `-- antes desta migration o CHECK era
--     alter table public.webhook_lead_captures
--       add constraint webhook_lead_captures_outcome_check
--       check (outcome in ('criado', 'duplicado')),
-- e o card atualizado caía na ponte do 23514.
`;
    const readLocal = read(TABLE_OF_CAPTURE, APPENDIX_OF_CONSTRAINT, prose);
    expect(readLocal, "a cerca leu um COMENTÁRIO como se fosse definição").toEqual(EXPECTED);
    expect(readLocal).toContain("atualizado");
  });
});
