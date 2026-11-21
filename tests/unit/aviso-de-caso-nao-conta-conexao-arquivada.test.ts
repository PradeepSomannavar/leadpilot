import { readFileSync, readdirSync } from "node:fs";
import { join } from "node:path";

import { describe, expect, it } from "vitest";

const MIGRATIONS = join(process.cwd(), "supabase", "migrations");
const BASELINE = readFileSync(join(process.cwd(), "supabase", "baseline.sql"), "utf8");

/** O comentário que abre a guarda. É a âncora; o texto vem por `indexOf` declarado. */
const ABRE_A_GUARDA = "O NÚMERO DE AVISO NÃO PODE SER UM NÚMERO DA PRÓPRIA ORGANIZAÇÃO";
/** A guarda do CLIENTE, que a mudança não toca — e é o controle de "uma coisa só". */
const ABRE_A_GUARDA_DE_CLIENTE = "O número de aviso vira INTERNO";
/** O que fecha cada guarda. */
const FECHA_A_GUARDA = "end if;";
/** O marcador de bloco do apêndice do baseline. */
const MARCA_DE_APENDICE = /^-- ---- .* \(migration \d+\) ----/m;

/** A última definição da função que o Postgres usa. */
function ultimaDefinicao(texto: string): string {
  const nome = "create or replace function public.fn_definir_aviso_de_caso";
  // `lastIndexOf`, nunca `find`: o baseline é dump + apêndice e a ÚLTIMA é a que
  // fica de pé. Ancorar na primeira mede a definição morta.
  const i = texto.lastIndexOf(nome);
  expect(i, `nenhuma definição de fn_definir_aviso_de_caso: ${nome}`).toBeGreaterThan(-1);
  const fim = texto.indexOf("$$;", i);
  return texto.slice(i, fim === -1 ? texto.length : fim + 3);
}

/** O trecho da guarda: do comentário que a abre até o `end if;` que a fecha. */
function guarda(corpo: string, ancora: string): string {
  const i = corpo.indexOf(ancora);
  expect(i, `a guarda ${JSON.stringify(ancora)} sumiu da função`).toBeGreaterThan(-1);
  const j = corpo.indexOf(FECHA_A_GUARDA, i);
  return corpo.slice(i, j === -1 ? corpo.length : j + FECHA_A_GUARDA.length);
}

/** As migrations que trazem o comentário da guarda, em ordem de aplicação. */
const cadeia = readdirSync(MIGRATIONS)
  .filter((f) => f.endsWith(".sql"))
  .sort()
  .map((arquivo) => ({ arquivo, texto: readFileSync(join(MIGRATIONS, arquivo), "utf8") }))
  .filter((x) => x.texto.includes(ABRE_A_GUARDA));

describe("a guarda de número da própria organização, nos dois artefatos", () => {
  it("a sonda está viva — a guarda existe na cadeia e no baseline", () => {
    // Sem este controle, um `indexOf` que voltasse -1 faria tudo passar por
    // vacuidade: é a mesma armadilha do "instrumento quebrado devolve zero".
    expect(
      cadeia.length,
      "nenhuma migration traz a guarda — o texto mudou de forma?",
    ).toBeGreaterThan(0);
    expect(MARCA_DE_APENDICE.test(BASELINE), "nenhum rótulo de apêndice no baseline").toBe(true);
    expect(BASELINE).toContain(ABRE_A_GUARDA);
  });

  it("a ÚLTIMA definição na CADEIA deixa a conexão arquivada de fora", () => {
    const ultima = cadeia.at(-1)!;
    const g = guarda(ultimaDefinicao(ultima.texto), ABRE_A_GUARDA);
    expect(
      g,
      `a guarda da 0292 (${ultima.arquivo}) conta a conexão arquivada: o número de uma conexão \
       removida fica bloqueado para sempre como destino do aviso`,
    ).toContain("s.archived_at is null");
  });

  it("a ÚLTIMA definição no BASELINE também — senão a correção não chega a quem tem VPS", () => {
    // O kit self-host aplica SÓ o `baseline.sql`. Migration sem o bloco do
    // apêndice é correção que não sai do repositório.
    const g = guarda(ultimaDefinicao(BASELINE), ABRE_A_GUARDA);
    expect(g, "o apêndice do baseline ficou com o corpo antigo da guarda").toContain(
      "s.archived_at is null",
    );
  });

  it("cadeia e baseline instalam o MESMO corpo da função", () => {
    const semComentarios = (sql: string) =>
      sql
        .split("\n")
        .map((l) => l.replace(/--.*$/, ""))
        .join(" ")
        .replace(/\$[a-z_]*\$/gi, "$$$$")
        .replace(/\s+/g, " ")
        .replace(/\s*([(),])\s*/g, "$1")
        .trim();
    const naCadeia = semComentarios(ultimaDefinicao(cadeia.at(-1)!.texto));
    const noBaseline = semComentarios(ultimaDefinicao(BASELINE));
    expect(
      noBaseline,
      "quem aplica a cadeia e quem aplica o baseline recebem corpos diferentes",
    ).toBe(naCadeia);
  });
});

describe("o conserto não enfraquece o que a guarda protegia", () => {
  it("a conexão ATIVA com o mesmo número continua recusada, nas duas grafias", () => {
    const g = guarda(ultimaDefinicao(cadeia.at(-1)!.texto), ABRE_A_GUARDA);
    expect(g).toContain("s.phone_number is not null");
    expect(g).toContain("regexp_replace(s.phone_number, '\\D', '', 'g') = any (v_variantes)");
    expect(g).toContain("raise exception 'aviso_de_caso_numero_da_propria_org'");
  });

  it("a guarda de número que já é CLIENTE não foi tocada — uma coisa só por vez", () => {
    // Ela responde a outra pergunta (o número vira INTERNO e as mensagens daquele
    // cliente param de chegar ao CRM) e continua exigindo `p_confirma_contato`.
    for (const artefato of [cadeia.at(-1)!.texto, BASELINE]) {
      const g = guarda(ultimaDefinicao(artefato), ABRE_A_GUARDA_DE_CLIENTE);
      expect(g).toContain("not coalesce(p_confirma_contato, false)");
      expect(g).toContain("raise exception 'aviso_de_caso_numero_de_cliente'");
      expect(g, "a guarda de cliente passou a ignorar arquivamento também").not.toContain(
        "archived_at",
      );
    }
  });
});
