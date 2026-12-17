import { readFileSync, readdirSync } from "node:fs";
import { join } from "node:path";

import { describe, expect, it } from "vitest";

const MIGRATIONS = join(process.cwd(), "supabase", "migrations");
const BASELINE = readFileSync(join(process.cwd(), "supabase", "baseline.sql"), "utf8");


const OPENS_STORES = "O NÚMERO DE AVISO NÃO PODE SER UM NÚMERO DA PRÓPRIA ORGANIZAÇÃO";

const OPENS_STORES_OF_CUSTOMER = "O número de aviso vira INTERNO";

const CLOSES_STORES = "end if;";

const BRAND_OF_APPENDIX = /^-- ---- .* \(migration \d+\) ----/m;


function lastDefinition(text: string): string {
  const name = "create or replace function public.fn_definir_aviso_de_caso";


  const i = text.lastIndexOf(name);
  expect(i, `nenhuma definição de fn_definir_aviso_de_caso: ${name}`).toBeGreaterThan(-1);
  const end = text.indexOf("$$;", i);
  return text.slice(i, end === -1 ? text.length : end + 3);
}


function stores(body: string, ancora: string): string {
  const i = body.indexOf(ancora);
  expect(i, `a guarda ${JSON.stringify(ancora)} sumiu da função`).toBeGreaterThan(-1);
  const j = body.indexOf(CLOSES_STORES, i);
  return body.slice(i, j === -1 ? body.length : j + CLOSES_STORES.length);
}


const chain = readdirSync(MIGRATIONS)
  .filter((f) => f.endsWith(".sql"))
  .sort()
  .map((file) => ({ arquivo: file, texto: readFileSync(join(MIGRATIONS, file), "utf8") }))
  .filter((x) => x.texto.includes(OPENS_STORES));

describe("the organization's own number guard, on the two artifacts", () => {
  it("the probe is alive — the guard exists in the chain and in the baseline", () => {


    expect(
      chain.length,
      "nenhuma migration traz a guarda — o texto mudou de forma?",
    ).toBeGreaterThan(0);
    expect(BRAND_OF_APPENDIX.test(BASELINE), "nenhum rótulo de apêndice no baseline").toBe(true);
    expect(BASELINE).toContain(OPENS_STORES);
  });

  it("the LAST definition in the CHAIN leaves the archived connection out", () => {
    const last = chain.at(-1)!;
    const g = stores(lastDefinition(last.texto), OPENS_STORES);
    expect(
      g,
      `a guarda da 0292 (${last.arquivo}) conta a conexão arquivada: o número de uma conexão \
       removida fica bloqueado para sempre como destino do aviso`,
    ).toContain("s.archived_at is null");
  });

  it("the LAST definition in BASELINE too — otherwise the correction won't reach those with VPS", () => {


    const g = stores(lastDefinition(BASELINE), OPENS_STORES);
    expect(g, "o apêndice do baseline ficou com o corpo antigo da guarda").toContain(
      "s.archived_at is null",
    );
  });

  it("chain and baseline install the SAME function body", () => {
    const withoutComments = (sql: string) =>
      sql
        .split("\n")
        .map((l) => l.replace(/--.*$/, ""))
        .join(" ")
        .replace(/\$[a-z_]*\$/gi, "$$$$")
        .replace(/\s+/g, " ")
        .replace(/\s*([(),])\s*/g, "$1")
        .trim();
    const inChain = withoutComments(lastDefinition(chain.at(-1)!.texto));
    const inBaseline = withoutComments(lastDefinition(BASELINE));
    expect(
      inBaseline,
      "quem aplica a cadeia e quem aplica o baseline recebem corpos diferentes",
    ).toBe(inChain);
  });
});

describe("the repair does not weaken what the guard protected", () => {
  it("the ACTIVE connection with the same number continues to be refused, in both spellings", () => {
    const g = stores(lastDefinition(chain.at(-1)!.texto), OPENS_STORES);
    expect(g).toContain("s.phone_number is not null");
    expect(g).toContain("regexp_replace(s.phone_number, '\\D', '', 'g') = any (v_variantes)");
    expect(g).toContain("raise exception 'aviso_de_caso_numero_da_propria_org'");
  });

  it("the number guard that is already a CUSTOMER was not touched — just one thing at a time", () => {


    for (const artefato of [chain.at(-1)!.texto, BASELINE]) {
      const g = stores(lastDefinition(artefato), OPENS_STORES_OF_CUSTOMER);
      expect(g).toContain("not coalesce(p_confirma_contato, false)");
      expect(g).toContain("raise exception 'aviso_de_caso_numero_de_cliente'");
      expect(g, "a guarda de cliente passou a ignorar arquivamento também").not.toContain(
        "archived_at",
      );
    }
  });
});
