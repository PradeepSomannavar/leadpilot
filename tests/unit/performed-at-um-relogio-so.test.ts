import { execFileSync } from "node:child_process";
import { readFileSync } from "node:fs";
import path from "node:path";

import { describe, expect, it } from "vitest";

const RAIZ = path.resolve(__dirname, "../..");

/** Onde mora código de produção. Sondas e testes ficam de fora de propósito:
 *  elas PODEM forjar instantes — é assim que se testa um relógio. */
const PASTAS = ["lib", "app", "hooks", "components"];

const MARCAS = ["crm_lead_activities", "emitLeadActivity", "buildLeadActivityRow"];

function arquivosQueEscrevemAtividade(): string[] {
  const achados = new Set<string>();
  for (const marca of MARCAS) {
    let saida = "";
    try {
      saida = execFileSync(
        "grep",
        ["-rl", "--include=*.ts", "--include=*.tsx", "--exclude=*.test.ts", "--exclude=*.test.tsx", marca, ...PASTAS],
        { cwd: RAIZ, encoding: "utf8" },
      );
    } catch {
      saida = "";
    }
    for (const a of saida.split("\n").filter(Boolean)) achados.add(a);
  }
  return [...achados].sort();
}

describe("performed_at vem de UM relógio só (o do banco)", () => {
  const arquivos = arquivosQueEscrevemAtividade();

  it("a varredura achou escritores — lista vazia é falha do instrumento", () => {
    expect(
      arquivos.length,
      `a varredura por ${MARCAS.join(" / ")} não achou arquivo nenhum em ` +
        `${PASTAS.join(", ")}. Isso é ERRO DO INSTRUMENTO — a tabela tem ` +
        "escritores. Ensine a varredura antes de confiar neste teste.",
    ).toBeGreaterThan(0);
  });

  it("nenhum deles define performed_at na escrita", () => {
    const infratores: string[] = [];
    for (const rel of arquivos) {
      const fonte = readFileSync(path.join(RAIZ, rel), "utf8");
      const RELOGIO_DO_CLIENTE = /new Date\(|Date\.now\(|toISOString\(|dayjs\(|DateTime\./;
      for (const linha of fonte.split("\n")) {
        const semComentario = linha.replace(/\/\/.*$/, "").replace(/^\s*\*.*$/, "");
        if (!/\bperformed_at\s*:/.test(semComentario)) continue;
        if (!RELOGIO_DO_CLIENTE.test(semComentario)) continue;
        infratores.push(`${rel}: ${linha.trim()}`);
      }
    }
    expect(
      infratores,
      "estes escrevem `performed_at` do lado do CLIENTE. A linha do tempo ordena " +
        "por essa coluna, e o relógio do processo diverge do banco (medido: 2s) — " +
        "eventos próximos saem FORA DE ORDEM, e ordem errada parece ordem certa. " +
        "Omita a coluna: o default `now()` do banco é o relógio de todos os " +
        `outros escritores.\n  ${infratores.join("\n  ")}`,
    ).toEqual([]);
  });
});
