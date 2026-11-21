import { readdirSync, readFileSync } from "node:fs";
import { join } from "node:path";

import { describe, expect, it } from "vitest";

const RAIZ = join(process.cwd(), "supabase");
const BASELINE = readFileSync(join(RAIZ, "baseline.sql"), "utf8");

const CADEIA = readdirSync(join(RAIZ, "migrations"))
  .filter((a) => a.endsWith(".sql"))
  .sort() // nome de arquivo = ordem de aplicação (timestamp no prefixo)
  .map((a) => readFileSync(join(RAIZ, "migrations", a), "utf8"))
  .join("\n");

function ultimoCorpo(texto: string): string {
  const re = /create or replace function public\.fn_mesclar_contatos\s*\(/gi;
  let ultimo: string | null = null;
  for (let m = re.exec(texto); m !== null; m = re.exec(texto)) {
    const abertura = /\$([a-z_]*)\$/i.exec(texto.slice(m.index, m.index + 600));
    if (!abertura) continue;
    const marca = abertura[0];
    const fim = texto.indexOf(marca, m.index + abertura.index + marca.length);
    ultimo = texto.slice(m.index, fim + marca.length);
  }
  if (ultimo === null) {
    throw new Error("fn_mesclar_contatos não encontrada no artefato");
  }
  return ultimo;
}

const CORPO_BASELINE = ultimoCorpo(BASELINE);
const CORPO_CADEIA = ultimoCorpo(CADEIA);

describe("a fusão de fichas e a identidade social", () => {
  it("a fusão HERDA o social_identity do contato que sai, nos DOIS artefatos", () => {
    for (const [nome, corpo] of [
      ["baseline", CORPO_BASELINE],
      ["cadeia de migrations", CORPO_CADEIA],
    ] as const) {
      expect(
        corpo,
        `${nome}: o select que lê a identidade social dos perdedores não está no corpo`,
      ).toContain("c.social_identity into v_social");
      expect(
        corpo,
        `${nome}: o update não escreve a identidade herdada no vencedor`,
      ).toContain("social_identity = coalesce(social_identity, v_social)");
    }
  });

  it("a herança tem guarda de unicidade contra um TERCEIRO contato vivo", () => {
    expect(CORPO_BASELINE).toMatch(
      /if v_social is not null and exists \(\s*select 1 from public\.contacts o\s*where o\.organization_id = p_organization_id and o\.is_merged_into is null\s*and o\.id <> p_contato_principal and o\.social_identity = v_social\s*\) then v_social := null; end if;/,
    );
    expect(CORPO_CADEIA).toMatch(
      /if v_social is not null and exists \([\s\S]*?o\.social_identity = v_social[\s\S]*?\) then v_social := null; end if;/,
    );
  });

  it("o vencedor que JÁ tem identidade social não é sobrescrito", () => {
    const update = /update public\.contacts set([\s\S]*?)where id = p_contato_principal/.exec(
      CORPO_BASELINE,
    );
    expect(update, "o update do vencedor não foi encontrado no corpo").not.toBeNull();
    expect(update?.[1]).toContain("social_identity = coalesce(social_identity, v_social)");
    expect(update?.[1]).not.toMatch(/social_identity\s*=\s*v_social\b/);
  });

  it("controle: a herança do waha_lid continua no lugar (corte vermelho/verde)", () => {
    // Caso que NÃO depende do conserto: se ele acusar, o instrumento (extração
    // do corpo) é que quebrou, não a mudança.
    expect(CORPO_BASELINE).toContain("source_metadata->>'waha_lid' into v_lid");
    expect(CORPO_CADEIA).toContain("source_metadata->>'waha_lid' into v_lid");
  });
});
