import fs from "node:fs";
import path from "node:path";

import { describe, expect, it } from "vitest";

const RAIZ = path.resolve(__dirname, "../..");

const DOCUMENTOS = ["README.md", "docs/SETUP.md"];

/** O documento que os outros têm de espelhar. Se ele mudar, os outros o seguem. */
const REFERENCIA = "README.md";

const EXIGIDAS = ["vector", "citext", "pg_trgm"];

const DIVERGENCIAS_CONGELADAS: ReadonlyArray<{ arquivo: string; motivo: string }> = [];

const DECLARACAO =
  /create\s+extension\s+(?:if\s+not\s+exists\s+)?([a-z0-9_]+)(?:\s+with\s+schema\s+([a-z0-9_]+))?/gi;

/** A linha que APLICA o schema. Extensão habilitada depois dela é instrução inútil. */
const APLICA_O_BASELINE = /psql[^\n]*-f\s+supabase\/baseline\.sql/;

interface Declaracao {
  nome: string;
  schema: string | null;
  /** índice 0-based da linha no arquivo — comparado com outro índice, nunca impresso como "linha N". */
  indice: number;
}

function linhas(doc: string): string[] {
  return fs.readFileSync(path.join(RAIZ, doc), "utf8").split("\n");
}

function extensoesDeclaradas(doc: string): Declaracao[] {
  const declaradas: Declaracao[] = [];
  linhas(doc).forEach((linha, indice) => {
    // `matchAll` devolve `undefined` por grupo ausente e o repo tem
    // `noUncheckedIndexedAccess`: o nome é lido com guarda, não com `!`.
    for (const casamento of linha.matchAll(DECLARACAO)) {
      const nome = casamento[1];
      if (!nome) continue;
      declaradas.push({
        nome: nome.toLowerCase(),
        schema: casamento[2]?.toLowerCase() ?? null,
        indice,
      });
    }
  });
  return declaradas;
}

/** Conjunto comparável: nome + schema, ordenado. `public.vector` ≠ `vector` sem schema. */
function conjunto(doc: string): string[] {
  return extensoesDeclaradas(doc)
    .map((d) => `${d.nome}@${d.schema ?? "(sem schema)"}`)
    .sort();
}

function indiceQueAplicaOBaseline(doc: string): number {
  return linhas(doc).findIndex((linha) => APLICA_O_BASELINE.test(linha));
}

function congelado(doc: string): boolean {
  return DIVERGENCIAS_CONGELADAS.some((d) => d.arquivo === doc);
}

describe("o bloco de `create extension` do setup diz o mesmo nos três documentos", () => {
  it("controle: os três documentos existem e a extração acha o bloco", () => {
    for (const doc of DOCUMENTOS) {
      expect(fs.existsSync(path.join(RAIZ, doc)), `documento sumiu: ${doc}`).toBe(true);
      expect(linhas(doc).length, `${doc} está vazio`).toBeGreaterThan(100);
    }

    expect(conjunto(REFERENCIA).join(" ")).toBe(
      ["citext@public", "pg_trgm@public", "vector@public"].join(" "),
    );
  });

  it("⭐ os documentos que ensinam a instalar declaram o MESMO conjunto de extensões", () => {
    const referencia = conjunto(REFERENCIA).join(" ");

    const divergentes = DOCUMENTOS.filter((doc) => doc !== REFERENCIA && !congelado(doc))
      .filter((doc) => conjunto(doc).join(" ") !== referencia)
      .map((doc) => `${doc} declara [${conjunto(doc).join(", ") || "nada"}]`);

    expect(
      divergentes,
      `o passo de extensões divergiu entre os documentos (referência: ${REFERENCIA} = [${referencia}]):\n` +
        `${divergentes.join("\n")}\n` +
        "As cópias são literais e não podem envelhecer separadas: iguale o bloco inteiro, " +
        "incluindo o `with schema`, ou registre em DIVERGENCIAS_CONGELADAS com o PR que conserta.",
    ).toEqual([]);
  });

  it("cada documento cobre o que o schema exige, e com o MESMO schema", () => {
    const faltando: string[] = [];
    const schemaErrado: string[] = [];

    for (const doc of DOCUMENTOS) {
      if (congelado(doc)) continue; // coberto pela dívida congelada, cobrada no último teste
      const declaradas = extensoesDeclaradas(doc);
      const nomes = declaradas.map((d) => d.nome);

      for (const exigida of EXIGIDAS) {
        if (!nomes.includes(exigida)) faltando.push(`${doc} → falta \`${exigida}\``);
      }

      for (const d of declaradas) {
        if (d.schema !== "public") schemaErrado.push(`${doc} → \`${d.nome}\` com schema ${d.schema ?? "nenhum"}`);
      }
    }

    expect(faltando, `extensão exigida pelo schema e ausente do passo manual:\n${faltando.join("\n")}`).toEqual([]);
    expect(
      schemaErrado,
      `extensão habilitada fora de \`public\` — o baseline a referencia em public:\n${schemaErrado.join("\n")}`,
    ).toEqual([]);
  });

  it("⭐ o bloco aparece ANTES da linha que aplica o baseline", () => {
    const problemas: string[] = [];

    for (const doc of DOCUMENTOS) {
      const bloco = extensoesDeclaradas(doc);
      const baseline = indiceQueAplicaOBaseline(doc);

      if (bloco.length === 0) {
        if (!congelado(doc)) problemas.push(`${doc} → não declara extensão nenhuma`);
        continue; // arquivo congelado sem bloco: a ordem não tem o que medir
      }

      if (baseline === -1) {
        problemas.push(`${doc} → declara extensões mas nunca aplica \`supabase/baseline.sql\`: bloco órfão`);
        continue;
      }

      const primeiro = Math.min(...bloco.map((d) => d.indice));
      if (primeiro >= baseline) {
        problemas.push(
          `${doc} → o bloco (índice ${primeiro}) vem DEPOIS da aplicação do baseline (índice ${baseline})`,
        );
      }
    }

    expect(
      problemas,
      `o passo de extensões não está onde precisa estar:\n${problemas.join("\n")}\n` +
        "Extensão habilitada depois do `psql -f supabase/baseline.sql` não habilita nada: o baseline " +
        "já parou em `type public.vector does not exist`.",
    ).toEqual([]);
  });

  it("⭐ extensão que o baseline cria em OUTRO schema não entra no passo manual (o caso pgcrypto)", () => {
    const criadasForaDoPublic = extensoesDeclaradas("supabase/baseline.sql")
      .filter((d) => d.schema !== null && d.schema !== "public")
      .map((d) => d.nome);
    expect(criadasForaDoPublic, "o baseline não cria mais `pgcrypto` fora de `public` — a régua desta cerca mudou").toContain(
      "pgcrypto",
    );

    const anunciadas: string[] = [];
    for (const doc of DOCUMENTOS) {
      for (const d of extensoesDeclaradas(doc)) {
        if (criadasForaDoPublic.includes(d.nome)) {
          anunciadas.push(`${doc} → \`${d.nome}\` (o baseline já a cria, e fora de \`public\`)`);
        }
      }
    }

    expect(
      anunciadas,
      `passo manual para extensão que o baseline habilita sozinho em outro schema:\n${anunciadas.join("\n")}\n` +
        "Remova a linha do doc; `pgcrypto` fica de fora do bloco de propósito.",
    ).toEqual([]);
  });

  it("`unaccent` fica de fora do bloco, e o teste guarda o motivo", () => {
    const comUnaccent = DOCUMENTOS.flatMap((doc) =>
      extensoesDeclaradas(doc)
        .filter((d) => d.nome === "unaccent")
        .map(() => `${doc} → \`unaccent\``),
    );

    expect(
      comUnaccent,
      `\`unaccent\` entrou no passo manual:\n${comUnaccent.join("\n")}\n` +
        "Ela vem pela própria migration 9098 (`create extension if not exists unaccent`), inline.",
    ).toEqual([]);

    // Onde a justificativa é verificável, ela é verificada: se a migration 9098 já
    // está no tree (o #3924 mergeou), ela tem de criar a extensão por conta própria.
    const migration9098 = "supabase/migrations/20261103150000_9098_busca_do_inbox_sem_acento.sql";
    if (fs.existsSync(path.join(RAIZ, migration9098))) {
      const texto = fs.readFileSync(path.join(RAIZ, migration9098), "utf8");
      expect(
        texto,
        `${migration9098} deixou de habilitar \`unaccent\` inline — aí o doc precisa do passo manual de volta`,
      ).toMatch(/create\s+extension\s+if\s+not\s+exists\s+unaccent/i);
    }
  });

  it("⭐ a dívida congelada se cobra: quem deixou de divergir exige a entrada FORA da lista", () => {
    const referencia = conjunto(REFERENCIA).join(" ");
    const pagas: string[] = [];

    for (const { arquivo, motivo } of DIVERGENCIAS_CONGELADAS) {
      expect(motivo, `${arquivo} está congelado sem citar o PR/issue que paga a dívida`).toMatch(/#\d+/);

      if (!fs.existsSync(path.join(RAIZ, arquivo))) continue; // o controle já reprova arquivo sumido

      if (conjunto(arquivo).join(" ") === referencia) {
        pagas.push(`${arquivo} → já declara [${referencia}]`);
      }
    }

    expect(
      pagas,
      `dívida paga: o arquivo congelado deixou de divergir — remova a entrada de DIVERGENCIAS_CONGELADAS:\n` +
        `${pagas.join("\n")}\n` +
        "A exceção existe para o intervalo em que o PR está aberto, não para sempre.",
    ).toEqual([]);
  });

  it("nenhuma entrada congelada é de arquivo que ainda diverge por motivo diferente do registrado", () => {
    const meioBloco = DIVERGENCIAS_CONGELADAS.filter(({ arquivo }) => {
      if (!fs.existsSync(path.join(RAIZ, arquivo))) return false;
      const declaradas = extensoesDeclaradas(arquivo);
      return declaradas.length > 0 && conjunto(arquivo).join(" ") !== conjunto(REFERENCIA).join(" ");
    }).map(({ arquivo }) => `${arquivo} declara [${conjunto(arquivo).join(", ")}]`);

    expect(
      meioBloco,
      `arquivo congelado com bloco PARCIAL — a exceção tolera ausência, não divergência parcial:\n` +
        `${meioBloco.join("\n")}\n` +
        "Complete o bloco (copie de README.md inteiro) ou corrija o documento.",
    ).toEqual([]);
  });
});
