import { existsSync, readFileSync } from "node:fs";
import { join } from "node:path";

import { describe, expect, it } from "vitest";

const MIGRATION = "supabase/migrations/20260925180000_0415_teto_de_tokens_ativos_por_organizacao.sql";
const read = (path: string): string => readFileSync(join(process.cwd(), path), "utf8");

const migration = read(MIGRATION);
const baseline = read("supabase/baseline.sql");
const manifest = read("supabase/migrations/MANIFEST.md");
const route = read("app/api/v1/settings/api-tokens/route.ts");
const catalog = read("lib/api/errors.ts");


function bodyOfFunction(text: string): string {
  const start = text.indexOf("create or replace function public.fn_teto_de_tokens_ativos()");
  if (start === -1) return "";
  const brand = /\$[a-z_]*\$/i.exec(text.slice(start, start + 600));
  if (!brand) return "";
  const end = text.indexOf(brand[0], start + brand.index + brand[0].length);
  if (end === -1) return "";
  return text
    .slice(start, end + brand[0].length)
    .split("\n")
    .map((l) => l.replace(/--.*$/, ""))
    .join(" ")
    .replace(/\s+/g, " ")
    .replace(/\s*([(),])\s*/g, "$1")
    .trim();
}

function ceilingOf(body: string): number {
  const beat = /v_teto\s+constant integer :=\s*(\d+)/.exec(body);
  if (!beat) throw new Error("v_teto não encontrada no corpo da função");
  return Number(beat[1]);
}

const bodyMigration = bodyOfFunction(migration);
const bodyBaseline = bodyOfFunction(baseline);
const appendix = baseline.indexOf(
  "-- ---- teto de tokens ativos por organização (migration 0415, issue #1448) ----",
);
const scan = baseline.indexOf(
  "-- ---- VARREDURA anon: função nova nasce exposta em quem ATUALIZA (migration 0116) ----",
);

const block = appendix > -1 && scan > appendix ? baseline.slice(appendix, scan) : "";

describe("cap on active tokens per organization (0415 / issue #1448)", () => {
  it("the triple exists: versioned migration, appendix in the baseline and line in the MANIFEST", () => {
    expect(existsSync(join(process.cwd(), MIGRATION))).toBe(true);
    expect(appendix, "apêndice da 0415 ausente do baseline.sql").toBeGreaterThan(-1);
    expect(manifest).toMatch(/\| `20260925180000` \| `0415_teto_de_tokens_ativos_por_organizacao` \|/);
  });

  it("the body of the appendix is the SAME as the migration — self-host and Supabase CLI cannot diverge", () => {
    expect(bodyMigration.length).toBeGreaterThan(0);
    expect(bodyBaseline).toBe(bodyMigration);
    expect(ceilingOf(bodyBaseline)).toBe(ceilingOf(bodyMigration));
  });

  it("the appendix enters BEFORE the anon scan (the fence that leaves no function exposed)", () => {
    expect(scan).toBeGreaterThan(-1);
    expect(appendix).toBeGreaterThan(-1);
    expect(appendix).toBeLessThan(scan);
  });

  it("the count ignores revoked and expired — that's what makes revoking free up space", () => {


    expect(bodyBaseline).toContain("and revoked_at is null");
    expect(bodyBaseline).toContain("expires_at is null or expires_at > now()");
    expect(bodyBaseline).toContain("where organization_id = new.organization_id");
    expect(bodyBaseline).toContain("select count(*)");
  });

  it("the refusal is at ceiling+1 (`>=`), not one more after it", () => {
    expect(bodyBaseline).toContain("if v_ativos >= v_teto then");
    expect(bodyBaseline).not.toContain("if v_ativos > v_teto then");
  });

  it("the lock is a BEFORE INSERT trigger, line by line, in api_tokens", () => {
    expect(block).toContain("create trigger trg_teto_de_tokens_ativos");
    expect(block).toContain("before insert on public.api_tokens");
    expect(block).toContain("for each row");
    expect(block).toContain("execute function public.fn_teto_de_tokens_ativos()");
  });

  it("the error is a specific message in PT409 that SAYS the limit and TELLS it to be revoked", () => {
    expect(bodyBaseline).toContain("using errcode = 'PT409'");
    expect(bodyBaseline).toContain("Teto de tokens ativos por organização atingido: % de %");
    expect(bodyBaseline).toContain("Revogue um token");
    expect(bodyBaseline).toContain("Configurações → Tokens de API → Revogar");
    expect(bodyBaseline).toContain("revogados ou expirados não contam");
  });

  it("the function is not RPC: the two origins of EXECUTE revoked (item 9 of the doctrine)", () => {
    expect(bodyBaseline).toContain("security definer");
    expect(bodyBaseline).toContain("set search_path = ''");
    expect(baseline).toContain(
      "revoke execute on function public.fn_teto_de_tokens_ativos() from public, anon, authenticated;",
    );
    expect(migration).toContain(
      "revoke execute on function public.fn_teto_de_tokens_ativos() from public, anon, authenticated;",
    );
  });

  it("the sender recognizes PT409 and returns 409 with the bank's message, without a copy of the number", () => {
    expect(route).toContain('if (insErr.code === "PT409")');
    expect(route).toContain('fail("api_token_teto_atingido", insErr.message, 409');

    expect(route).not.toContain("Teto de tokens ativos por organização");
    expect(route).not.toContain(`v_teto`);
  });

  it("the refusal code is stated in the error catalog (wire contract)", () => {
    expect(catalog).toMatch(/api_token_teto_atingido:\s*"api_token_teto_atingido"/);
  });

  it("the limit is ONLY in the schema artifacts — no product code repeats it", () => {
    const ceiling = ceilingOf(bodyMigration);
    expect(ceiling).toBeGreaterThan(0);

    expect(migration).toContain(`v_teto   constant integer := ${ceiling}`);
    expect(baseline).toContain(`v_teto   constant integer := ${ceiling}`);

    expect(route).not.toMatch(/limite de \d+ tokens/i);
    expect(catalog).not.toMatch(/limite de \d+ tokens/i);
  });
});
