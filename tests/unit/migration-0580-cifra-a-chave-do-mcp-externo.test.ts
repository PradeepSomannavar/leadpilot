import { readdirSync, readFileSync } from "node:fs";
import { join, resolve } from "node:path";

import { describe, expect, it } from "vitest";

const ROOT = resolve(process.cwd());
const MIGRATIONS = join(ROOT, "supabase", "migrations");
const PREFIX_NUMBER = /_(\d{4,5})_[a-z0-9_]+\.sql$/;

function fileOf0580(): { nome: string; conteudo: string } | null {
  const name = readdirSync(MIGRATIONS).find(
    (file) => file.endsWith("_0580_chave_cifrada_do_mcp_externo.sql"),
  );
  if (!name) return null;
  return { nome: name, conteudo: readFileSync(join(MIGRATIONS, name), "utf8") };
}

describe("external MCP server key comes out of jsonb (#2147, item 3)", () => {
  it("there is migration 0580 with header `-- manifest:`", () => {
    const file = fileOf0580();
    expect(file, "migration 0580 ausente em supabase/migrations/").not.toBeNull();
    expect(file!.conteudo).toMatch(/^-- manifest: .+/m);
  });

  it("the NUMBER is unique — two brothers measuring the next free on the same day collide", () => {
    const numbers = readdirSync(MIGRATIONS)
      .map((name) => PREFIX_NUMBER.exec(name)?.[1])
      .filter((number): number is string => Boolean(number));
    const repeated = numbers.filter((number, i) => numbers.indexOf(number) !== i);
    expect(repeated, "número de migration repetido").toEqual([]);
    expect(numbers).toContain("0580");
  });

  it("creates the four encrypted columns, idempotently", () => {
    const content = fileOf0580()!.conteudo;
    for (const column of [
      "mcp_externo_chave_encrypted",
      "mcp_externo_chave_iv",
      "mcp_externo_chave_tag",
      "mcp_externo_chave_last4",
    ]) {
      expect(content, `coluna ${column} não declarada`).toContain(column);
    }
    expect(content).toContain("add column if not exists");


    expect(content).not.toMatch(/create (or replace )?function/i);
  });

  it("0580 is described in ONE PLACE: the header, not the MANIFEST.md", () => {
    const man = readFileSync(join(MIGRATIONS, "MANIFEST.md"), "utf8");
    expect(
      man,
      "a 0580 está no MANIFEST.md E no cabeçalho do .sql — uma fonte só",
    ).not.toContain("0580_chave_cifrada_do_mcp_externo");
  });

  it("baseline.sql mirrors the appendix — this is what the self-host applies", () => {
    const baseline = readFileSync(join(ROOT, "supabase", "baseline.sql"), "utf8");
    expect(baseline, "apêndice 0580 ausente do baseline.sql").toContain(
      "APÊNDICE 0580",
    );
    expect(baseline).toContain("add column if not exists mcp_externo_chave_encrypted bytea");
    expect(baseline).toContain("add column if not exists mcp_externo_chave_last4 text");

    expect(baseline).toMatch(
      /alter table public\.organizations\n\s+add column if not exists mcp_externo_chave_encrypted bytea/,
    );
  });
});
