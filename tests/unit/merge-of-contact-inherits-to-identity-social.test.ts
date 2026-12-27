import { readdirSync, readFileSync } from "node:fs";
import { join } from "node:path";

import { describe, expect, it } from "vitest";

const ROOT = join(process.cwd(), "supabase");
const BASELINE = readFileSync(join(ROOT, "baseline.sql"), "utf8");

const CHAIN = readdirSync(join(ROOT, "migrations"))
  .filter((a) => a.endsWith(".sql"))
  .sort()
  .map((a) => readFileSync(join(ROOT, "migrations", a), "utf8"))
  .join("\n");

function lastBody(text: string): string {
  const re = /create or replace function public\.fn_mesclar_contatos\s*\(/gi;
  let last: string | null = null;
  for (let m = re.exec(text); m !== null; m = re.exec(text)) {
    const opening = /\$([a-z_]*)\$/i.exec(text.slice(m.index, m.index + 600));
    if (!opening) continue;
    const brand = opening[0];
    const end = text.indexOf(brand, m.index + opening.index + brand.length);
    last = text.slice(m.index, end + brand.length);
  }
  if (last === null) {
    throw new Error("fn_mesclar_contatos não encontrada no artefato");
  }
  return last;
}

const BODY_BASELINE = lastBody(BASELINE);
const BODY_CHAIN = lastBody(CHAIN);

describe("the fusion of tokens and social identity", () => {
  it("the fusion INHERITS the social_identity of the outgoing contact, in the TWO artifacts", () => {
    for (const [name, body] of [
      ["baseline", BODY_BASELINE],
      ["cadeia de migrations", BODY_CHAIN],
    ] as const) {
      expect(
        body,
        `${name}: o select que lê a identidade social dos perdedores não está no corpo`,
      ).toContain("c.social_identity into v_social");
      expect(
        body,
        `${name}: o update não escreve a identidade herdada no vencedor`,
      ).toContain("social_identity = coalesce(social_identity, v_social)");
    }
  });

  it("the inheritance has sole custody against a THIRD living contact", () => {
    expect(BODY_BASELINE).toMatch(
      /if v_social is not null and exists \(\s*select 1 from public\.contacts o\s*where o\.organization_id = p_organization_id and o\.is_merged_into is null\s*and o\.id <> p_contato_principal and o\.social_identity = v_social\s*\) then v_social := null; end if;/,
    );
    expect(BODY_CHAIN).toMatch(
      /if v_social is not null and exists \([\s\S]*?o\.social_identity = v_social[\s\S]*?\) then v_social := null; end if;/,
    );
  });

  it("the winner who ALREADY has a social identity is not overwritten", () => {
    const update = /update public\.contacts set([\s\S]*?)where id = p_contato_principal/.exec(
      BODY_BASELINE,
    );
    expect(update, "o update do vencedor não foi encontrado no corpo").not.toBeNull();
    expect(update?.[1]).toContain("social_identity = coalesce(social_identity, v_social)");
    expect(update?.[1]).not.toMatch(/social_identity\s*=\s*v_social\b/);
  });

  it("control: waha_lid inheritance remains in place (red/green cut)", () => {


    expect(BODY_BASELINE).toContain("source_metadata->>'waha_lid' into v_lid");
    expect(BODY_CHAIN).toContain("source_metadata->>'waha_lid' into v_lid");
  });
});
