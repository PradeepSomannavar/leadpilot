import fs from "node:fs";
import path from "node:path";

import { describe, expect, it } from "vitest";

const ROOT = path.resolve(__dirname, "../..");

const DOCUMENTS = ["README.md", "docs/SETUP.md"];


const REFERENCIA = "README.md";

const REQUIRED = ["vector", "citext", "pg_trgm"];

const DIVERGENCIAS_CONGELADAS: ReadonlyArray<{ arquivo: string; motivo: string }> = [];

const DECLARATION =
  /create\s+extension\s+(?:if\s+not\s+exists\s+)?([a-z0-9_]+)(?:\s+with\s+schema\s+([a-z0-9_]+))?/gi;


const APPLIES_BASELINE = /psql[^\n]*-f\s+supabase\/baseline\.sql/;

interface Declaration {
  nome: string;
  schema: string | null;

  indice: number;
}

function rows(doc: string): string[] {
  return fs.readFileSync(path.join(ROOT, doc), "utf8").split("\n");
}

function extensionsDeclared(doc: string): Declaration[] {
  const declared: Declaration[] = [];
  rows(doc).forEach((row, index) => {


    for (const matching of row.matchAll(DECLARATION)) {
      const name = matching[1];
      if (!name) continue;
      declared.push({
        nome: name.toLowerCase(),
        schema: matching[2]?.toLowerCase() ?? null,
        indice: index,
      });
    }
  });
  return declared;
}


function setValue(doc: string): string[] {
  return extensionsDeclared(doc)
    .map((d) => `${d.nome}@${d.schema ?? "(sem schema)"}`)
    .sort();
}

function indexThatAppliesBaseline(doc: string): number {
  return rows(doc).findIndex((row) => APPLIES_BASELINE.test(row));
}

function frozen(doc: string): boolean {
  return DIVERGENCIAS_CONGELADAS.some((d) => d.arquivo === doc);
}

describe("the `create extension` block in the setup says the same in all three documents", () => {
  it("control: the three documents exist and the extraction finds the block", () => {
    for (const doc of DOCUMENTS) {
      expect(fs.existsSync(path.join(ROOT, doc)), `documento sumiu: ${doc}`).toBe(true);
      expect(rows(doc).length, `${doc} está vazio`).toBeGreaterThan(100);
    }

    expect(setValue(REFERENCIA).join(" ")).toBe(
      ["citext@public", "pg_trgm@public", "vector@public"].join(" "),
    );
  });

  it("⭐ the documents that teach how to install declare the SAME set of extensions", () => {
    const referencia = setValue(REFERENCIA).join(" ");

    const divergentes = DOCUMENTS.filter((doc) => doc !== REFERENCIA && !frozen(doc))
      .filter((doc) => setValue(doc).join(" ") !== referencia)
      .map((doc) => `${doc} declara [${setValue(doc).join(", ") || "nada"}]`);

    expect(
      divergentes,
      `o passo de extensões divergiu entre os documentos (referência: ${REFERENCIA} = [${referencia}]):\n` +
        `${divergentes.join("\n")}\n` +
        "As cópias são literais e não podem envelhecer separadas: iguale o bloco inteiro, " +
        "incluindo o `with schema`, ou registre em DIVERGENCIAS_CONGELADAS com o PR que conserta.",
    ).toEqual([]);
  });

  it("each document covers what the schema requires, and with the SAME schema", () => {
    const missing: string[] = [];
    const schemaWrong: string[] = [];

    for (const doc of DOCUMENTS) {
      if (frozen(doc)) continue;
      const declared = extensionsDeclared(doc);
      const names = declared.map((d) => d.nome);

      for (const required of REQUIRED) {
        if (!names.includes(required)) missing.push(`${doc} → falta \`${required}\``);
      }

      for (const d of declared) {
        if (d.schema !== "public") schemaWrong.push(`${doc} → \`${d.nome}\` com schema ${d.schema ?? "nenhum"}`);
      }
    }

    expect(missing, `extensão exigida pelo schema e ausente do passo manual:\n${missing.join("\n")}`).toEqual([]);
    expect(
      schemaWrong,
      `extensão habilitada fora de \`public\` — o baseline a referencia em public:\n${schemaWrong.join("\n")}`,
    ).toEqual([]);
  });

  it("⭐ the block appears BEFORE the line that applies the baseline", () => {
    const problems: string[] = [];

    for (const doc of DOCUMENTS) {
      const block = extensionsDeclared(doc);
      const baseline = indexThatAppliesBaseline(doc);

      if (block.length === 0) {
        if (!frozen(doc)) problems.push(`${doc} → não declara extensão nenhuma`);
        continue;
      }

      if (baseline === -1) {
        problems.push(`${doc} → declara extensões mas nunca aplica \`supabase/baseline.sql\`: bloco órfão`);
        continue;
      }

      const first = Math.min(...block.map((d) => d.indice));
      if (first >= baseline) {
        problems.push(
          `${doc} → o bloco (índice ${first}) vem DEPOIS da aplicação do baseline (índice ${baseline})`,
        );
      }
    }

    expect(
      problems,
      `o passo de extensões não está onde precisa estar:\n${problems.join("\n")}\n` +
        "Extensão habilitada depois do `psql -f supabase/baseline.sql` não habilita nada: o baseline " +
        "já parou em `type public.vector does not exist`.",
    ).toEqual([]);
  });

  it("⭐ extension that the baseline creates in ANOTHER schema does not enter the manual step (the pgcrypto case)", () => {
    const createdOutOfPublic = extensionsDeclared("supabase/baseline.sql")
      .filter((d) => d.schema !== null && d.schema !== "public")
      .map((d) => d.nome);
    expect(createdOutOfPublic, "o baseline não cria mais `pgcrypto` fora de `public` — a régua desta cerca mudou").toContain(
      "pgcrypto",
    );

    const anunciadas: string[] = [];
    for (const doc of DOCUMENTS) {
      for (const d of extensionsDeclared(doc)) {
        if (createdOutOfPublic.includes(d.nome)) {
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

  it("`unaccent` is left out of the block, and the test keeps the reason", () => {
    const withUnaccent = DOCUMENTS.flatMap((doc) =>
      extensionsDeclared(doc)
        .filter((d) => d.nome === "unaccent")
        .map(() => `${doc} → \`unaccent\``),
    );

    expect(
      withUnaccent,
      `\`unaccent\` entrou no passo manual:\n${withUnaccent.join("\n")}\n` +
        "Ela vem pela própria migration 9098 (`create extension if not exists unaccent`), inline.",
    ).toEqual([]);



    const migration9098 = "supabase/migrations/20261103150000_9098_busca_do_inbox_sem_acento.sql";
    if (fs.existsSync(path.join(ROOT, migration9098))) {
      const text = fs.readFileSync(path.join(ROOT, migration9098), "utf8");
      expect(
        text,
        `${migration9098} deixou de habilitar \`unaccent\` inline — aí o doc precisa do passo manual de volta`,
      ).toMatch(/create\s+extension\s+if\s+not\s+exists\s+unaccent/i);
    }
  });

  it("⭐ the frozen debt is recovered: those who no longer disagree demand to be OFF the list", () => {
    const referencia = setValue(REFERENCIA).join(" ");
    const pagas: string[] = [];

    for (const { arquivo: file, motivo: reason } of DIVERGENCIAS_CONGELADAS) {
      expect(reason, `${file} está congelado sem citar o PR/issue que paga a dívida`).toMatch(/#\d+/);

      if (!fs.existsSync(path.join(ROOT, file))) continue;

      if (setValue(file).join(" ") === referencia) {
        pagas.push(`${file} → já declara [${referencia}]`);
      }
    }

    expect(
      pagas,
      `dívida paga: o arquivo congelado deixou de divergir — remova a entrada de DIVERGENCIAS_CONGELADAS:\n` +
        `${pagas.join("\n")}\n` +
        "A exceção existe para o intervalo em que o PR está aberto, não para sempre.",
    ).toEqual([]);
  });

  it("no frozen entry is from a file that still differs for a reason other than that recorded", () => {
    const mediumBlock = DIVERGENCIAS_CONGELADAS.filter(({ arquivo: file }) => {
      if (!fs.existsSync(path.join(ROOT, file))) return false;
      const declared = extensionsDeclared(file);
      return declared.length > 0 && setValue(file).join(" ") !== setValue(REFERENCIA).join(" ");
    }).map(({ arquivo: file }) => `${file} declara [${setValue(file).join(", ")}]`);

    expect(
      mediumBlock,
      `arquivo congelado com bloco PARCIAL — a exceção tolera ausência, não divergência parcial:\n` +
        `${mediumBlock.join("\n")}\n` +
        "Complete o bloco (copie de README.md inteiro) ou corrija o documento.",
    ).toEqual([]);
  });
});
