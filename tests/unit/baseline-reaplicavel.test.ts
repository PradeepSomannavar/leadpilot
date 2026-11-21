import { readFileSync } from "node:fs";
import { join } from "node:path";

import { describe, expect, it } from "vitest";

const SQL = readFileSync(join(process.cwd(), "supabase/baseline.sql"), "utf8");
const LINHAS = SQL.split("\n");

const INICIO_DO_APENDICE = LINHAS.findIndex((l) => /^-- ---- .* \(migration \d+\) ----/.test(l));

describe("baseline.sql é re-aplicável", () => {
  it("o instrumento está vivo: acha o corpo, o apêndice e a fronteira", () => {
    // Controle positivo. Sem isto, um regex que parou de casar devolve lista vazia,
    // e lista vazia satisfaz "todo elemento" — o gate ficaria verde vigiando nada.
    expect(INICIO_DO_APENDICE, "fronteira corpo/apêndice não encontrada").toBeGreaterThan(1000);
    expect(LINHAS.length, "baseline suspeitosamente curto").toBeGreaterThan(10_000);
    expect(
      (SQL.match(/^CREATE TABLE IF NOT EXISTS /gm) ?? []).length,
      "tabelas do corpo já eram guardadas — se isto zerar, o arquivo não é o que se pensa",
    ).toBeGreaterThan(30);
  });

  it("todo CREATE INDEX do corpo tem IF NOT EXISTS", () => {
    const nus = LINHAS.map((l, i) => ({ l, i }))
      .filter(({ l }) => /^CREATE (UNIQUE )?INDEX (?!IF NOT EXISTS)/.test(l))
      .map(({ l, i }) => `${i + 1}: ${l.slice(0, 70)}`);

    expect(nus, "CREATE INDEX sem IF NOT EXISTS: re-aplicar erra 'relation already exists'").toEqual(
      [],
    );
  });

  it("todo ADD CONSTRAINT está dentro de guarda", () => {
    const semGuarda: string[] = [];
    for (let i = 0; i < LINHAS.length; i++) {
      if (!/^\s+ADD CONSTRAINT /.test(LINHAS[i] ?? "")) continue;
      const janela = LINHAS.slice(Math.max(0, i - 6), i).join("\n");
      if (!janela.includes("DO $baseline_guard$ BEGIN")) {
        semGuarda.push(`${i + 1}: ${(LINHAS[i] ?? "").trim().slice(0, 60)}`);
      }
    }
    expect(
      semGuarda,
      "ADD CONSTRAINT sem guarda: re-aplicar erra 'already exists' / 'multiple primary keys'",
    ).toEqual([]);
  });

  it("todo `add constraint` do APÊNDICE está guardado — e é lá que schema novo entra", () => {
    const semGuarda: string[] = [];
    for (let i = 0; i < LINHAS.length; i++) {
      const m = (LINHAS[i] ?? "").match(/^\s*add constraint\s+([A-Za-z0-9_]+)/);
      if (!m) continue;
      const nome = m[1]!;
      const janela = LINHAS.slice(Math.max(0, i - 10), i).join("\n");
      const guardado =
        // 1. drop+add do MESMO nome — a forma canônica do apêndice
        new RegExp(`drop constraint if exists\\s+${nome}\\b`, "i").test(janela) ||
        // 2. bloco anônimo que engole a duplicata
        /exception when duplicate_object/.test(LINHAS.slice(i, i + 12).join("\n")) ||
        // 3. consulta explícita ao catálogo
        /from pg_constraint/.test(janela) ||
        // 4. a guarda gerada do corpo, caso o apêndice a use
        janela.includes("DO $baseline_guard$ BEGIN");
      if (!guardado) semGuarda.push(`${i + 1}: ${(LINHAS[i] ?? "").trim().slice(0, 60)}`);
    }
    expect(
      semGuarda,
      "add constraint sem drop-if-exists nem guarda: o update.sh do clone erra 'already exists'",
    ).toEqual([]);
  });

  it("toda CREATE POLICY está guardada — e cada zona com a forma que lhe cabe", () => {
    const problemas: string[] = [];
    const linhaDoPrimeiroDrop = new Map<string, number>();
    for (let i = 0; i < LINHAS.length; i++) {
      const d = (LINHAS[i] ?? "").match(/drop policy if exists "?([^"\s]+)"?\s/i);
      const alvo = d?.[1]?.toLowerCase();
      if (alvo && !linhaDoPrimeiroDrop.has(alvo)) linhaDoPrimeiroDrop.set(alvo, i);
    }
    let guardadasNoCorpo = 0;
    let guardadasNoApendice = 0;

    for (let i = 0; i < LINHAS.length; i++) {
      const linha = LINHAS[i] ?? "";
      const m = linha.match(/^(?:CREATE|create) POLICY "?([^"\s]+)"?/i) ?? linha.match(/^create policy "([^"]+)"/);
      if (!m) continue;
      const nome = m[1] ?? "";
      const janela = LINHAS.slice(Math.max(0, i - 4), i).join("\n");

      if (i < INICIO_DO_APENDICE) {
        // CORPO: guarda `IF NOT EXISTS`. Nunca drop — ver o cabeçalho.
        if (janela.includes("FROM pg_policy")) guardadasNoCorpo++;
        else problemas.push(`corpo ${i + 1}: "${nome}" sem guarda IF NOT EXISTS`);
        if (janela.includes("DROP POLICY IF EXISTS")) {
          problemas.push(
            `corpo ${i + 1}: "${nome}" usa drop+create — a janela apaga a policy se o update morrer no meio`,
          );
        }
      } else {
        const dropAntes = (linhaDoPrimeiroDrop.get(nome.toLowerCase()) ?? Infinity) < i;
        if (dropAntes) guardadasNoApendice++;
        else problemas.push(`apêndice ${i + 1}: "${nome}" sem drop-if-exists — mudança de corpo não chega`);
      }
    }

    expect(problemas).toEqual([]);

    expect(guardadasNoCorpo, "policies guardadas no corpo").toBeGreaterThan(25);
    expect(guardadasNoApendice, "policies guardadas no apêndice").toBeGreaterThan(70);
  });
});
