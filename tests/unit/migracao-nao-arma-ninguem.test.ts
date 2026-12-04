import { readFileSync } from "node:fs";
import { join } from "node:path";

import { describe, expect, it } from "vitest";

const ROOT = process.cwd();
const MIGRATION = join(ROOT, "supabase", "migrations", "20260814210000_0159_o_teto_que_vincula.sql");
const BASELINE = join(ROOT, "supabase", "baseline.sql");


const LABEL = "-- ---- o teto de IA que vincula (migration 0159) ----";


const RESCUE_START = "-- >>> RESGATE B->A: INICIO <<<";
const RESCUE_END = "-- >>> RESGATE B->A: FIM <<<";

function withoutComments(text: string): string {
  return text.replace(/--[^\n]*/g, (m) => " ".repeat(m.length));
}


function rowOf(text: string, offset: number): number {
  return text.slice(0, offset).split("\n").length;
}

function blockCeiling(text: string): string | null {
  const start = text.indexOf(LABEL);
  if (start === -1) return null;
  const rest = text.slice(start + LABEL.length);
  const end = rest.indexOf("\n-- ---- ");
  return rest.slice(0, end === -1 ? undefined : end);
}


function rangeDoRescue(text: string): [number, number] | null {
  const i = text.indexOf(RESCUE_START);
  const f = text.indexOf(RESCUE_END);
  if (i === -1 || f === -1 || f < i) return null;
  return [i, f + RESCUE_END.length];
}

interface Find {
  linha: number;
  trecho: string;
}

function outDoRescue(text: string, offset: number): boolean {
  const range = rangeDoRescue(text);
  if (range === null) return true;
  return offset < range[0] || offset >= range[1];
}

const ASSIGNMENT = /enforcement_mode\s*=\s*'([a-z_]+)'/gi;
const DEFAULT_OF_COLUMN = /enforcement_mode\b[^;']*\bdefault\s+'([a-z_]+)'/gi;

function armsSomeone(text: string): Find[] {
  const limpo = withoutComments(text);
  return [...limpo.matchAll(ASSIGNMENT), ...limpo.matchAll(DEFAULT_OF_COLUMN)]
    .filter((m) => (m[1] ?? "").toLowerCase() !== "off")
    .filter((m) => outDoRescue(text, m.index))
    .map((m) => ({ linha: rowOf(text, m.index), trecho: m[0] }));
}


function reescreveCeiling(text: string): Find[] {
  const limpo = withoutComments(text);
  return [...limpo.matchAll(/monthly_limit_cents\s*=/gi)]
    .filter((m) => outDoRescue(text, m.index))
    .map((m) => ({ linha: rowOf(text, m.index), trecho: m[0] }));
}


function touchesInColumn(text: string): Find[] {
  const limpo = withoutComments(text);
  return [...limpo.matchAll(/alter\s+column\s+"?monthly_limit_cents/gi)].map((m) => ({
    linha: rowOf(text, m.index),
    trecho: m[0],
  }));
}


function normalize(sql: string): string {
  return sql.replace(/\s+/g, " ").trim();
}

const migration = readFileSync(MIGRATION, "utf8");
const baseline = readFileSync(BASELINE, "utf8");

const FILES: Array<{ nome: string; texto: string }> = [
  { nome: "supabase/migrations/20260814210000_0159_o_teto_que_vincula.sql", texto: migration },
  { nome: "supabase/baseline.sql", texto: baseline },
];

describe("0159 — migration does not arm anyone", () => {
  describe("void guards (without them, green for not measuring anything)", () => {
    it("both files exist and are not empty", () => {
      expect(migration.length).toBeGreaterThan(2000);
      expect(baseline.length).toBeGreaterThan(100000);
    });

    it("the block label appears exactly once in each file", () => {
      for (const { nome: name, texto: text } of FILES) {
        expect(text.split(LABEL).length - 1, `rótulo em ${name}`).toBe(1);
      }
    });

    it("Ransom markers appear once on each file, in order", () => {
      for (const { nome: name, texto: text } of FILES) {
        expect(text.split(RESCUE_START).length - 1, `INICIO em ${name}`).toBe(1);
        expect(text.split(RESCUE_END).length - 1, `FIM em ${name}`).toBe(1);
        expect(rangeDoRescue(text), `faixa em ${name}`).not.toBeNull();
      }
    });

    it("the shared block is the SAME text in both files", () => {


      const inMigration = blockCeiling(migration);
      const inBaseline = blockCeiling(baseline);
      expect(inMigration).not.toBeNull();
      expect(inBaseline).not.toBeNull();
      expect(normalize(inBaseline ?? "")).toEqual(normalize(inMigration ?? ""));
    });

    it("the rescue REALLY arms someone (positive control)", () => {
      for (const { nome: name, texto: text } of FILES) {
        const range = rangeDoRescue(text);
        expect(range, name).not.toBeNull();
        const inside = text.slice(range?.[0] ?? 0, range?.[1] ?? 0);
        expect(inside, `o bloco de resgate de ${name} não escreve 'bloquear'`).toMatch(
          /enforcement_mode\s*=\s*'bloquear'/i,
        );
        expect(inside, `o bloco de resgate de ${name} não escreve monthly_limit_cents`).toMatch(
          /monthly_limit_cents\s*=/i,
        );
      }
    });

    it("comment neutralizer preserves offsets", () => {
      const original = "abc -- comentário\ndef";
      expect(withoutComments(original)).toHaveLength(original.length);
      expect(withoutComments(original)).toBe("abc              \ndef");
    });
  });

  for (const { nome: name, texto: text } of FILES) {
    describe(name, () => {
      it("(a) nothing writes enforcement_mode ≠ 'off' outside of rescue", () => {
        expect(
          armsSomeone(text),
          "Uma linha fora do bloco RESGATE B->A arma organizações que não pediram.\n" +
            "A barreira desta migration é a AUSÊNCIA de UPDATE: enforcement_mode nasce\n" +
            "'off' pelo DEFAULT do ALTER, e nenhum dado de hoje pode satisfazer a condição\n" +
            "de bloqueio. Escrever outro valor em qualquer outro bloco cala a IA de quem\n" +
            "só atualizou o sistema.",
        ).toEqual([]);
      });

      it("(b) nothing rewrites monthly_limit_cents outside the redemption", () => {
        expect(
          reescreveCeiling(text),
          "Escrita em monthly_limit_cents fora do bloco RESGATE B->A.\n" +
            "Não tocar nessa coluna é o que torna o apêndice idempotente SEM guarda de\n" +
            "catálogo, e é o que impede o `update.sh` de sobrescrever, a cada atualização,\n" +
            "o teto que a pessoa escolheu na tela.",
        ).toEqual([]);
      });

      it("(c) none `alter column monthly_limit_cents`", () => {
        expect(
          touchesInColumn(text),
          "`alter column monthly_limit_cents` reabre a família de falha que matou um\n" +
            "desenho concorrente: DDL que habilita um dado rodando DEPOIS do dado, erro\n" +
            "engolido pelo `update.sh` (que roda sem ON_ERROR_STOP), exit 0, e a coluna\n" +
            "nova inexistente no clone — 42703 em toda chamada de IA no release seguinte.",
        ).toEqual([]);
      });
    });
  }

  describe("negative control — the detector sees the violation when it exists", () => {
    it("(a) accuses an UPDATE that arms everyone", () => {
      const sabotado = `${migration}\nupdate public.ai_budgets set enforcement_mode = 'bloquear';\n`;
      expect(armsSomeone(sabotado).length - armsSomeone(migration).length).toBe(1);
    });

    it("(a) also accuses a DEFAULT that creates the column", () => {
      const sabotado = migration.replace(
        "add column if not exists enforcement_mode text not null default 'off';",
        "add column if not exists enforcement_mode text not null default 'bloquear';",
      );
      expect(sabotado).not.toEqual(migration);
      expect(armsSomeone(sabotado).length - armsSomeone(migration).length).toBe(1);
    });

    it("(b) accuses a ceiling rewrite outside of the rescue", () => {
      const sabotado = `${migration}\nupdate public.ai_budgets set monthly_limit_cents = 0;\n`;
      expect(reescreveCeiling(sabotado).length - reescreveCeiling(migration).length).toBe(1);
    });

    it("(c) accuses `drop not null` who killed the competing design", () => {
      const sabotado = `${migration}\nalter table public.ai_budgets alter column monthly_limit_cents drop not null;\n`;
      expect(touchesInColumn(sabotado).length - touchesInColumn(migration).length).toBe(1);
    });

    it("the prose that describes the rule is not confused with code", () => {


      const prose =
        "-- o único bloco que escreve enforcement_mode = 'bloquear' é o resgate\n" +
        "-- e nenhuma linha faz monthly_limit_cents = null nem alter column monthly_limit_cents\n";
      expect(armsSomeone(prose)).toEqual([]);
      expect(reescreveCeiling(prose)).toEqual([]);
      expect(touchesInColumn(prose)).toEqual([]);
    });
  });
});
