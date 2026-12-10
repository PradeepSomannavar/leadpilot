import { readdirSync, readFileSync } from "node:fs";
import path from "node:path";

import { describe, expect, it } from "vitest";

const DIR_MIGRATIONS = path.join(process.cwd(), "supabase", "migrations");

const REMOVALS_DELIBERATE: Record<string, { valores: string[]; porque: string }> = {
  "20260918231000_0312_aviso_de_followup_sem_agente.sql::agent_inbox_items_kind_check": {
    valores: ["aviso_de_caso_nao_entregue"],
    porque:
      "NÃO é remoção de propósito, e NÃO existe na `main`: é o ENCONTRO de duas " +
      "branches represadas. A 0292 (casos vivos) acrescentou `aviso_de_caso_nao_entregue` " +
      "e ficou parada; a 0312 reconstruiu a constraint a partir do estado que ENXERGAVA, " +
      "sem o valor da outra. Nenhum dos dois lados errou — na `main` sozinha a 0312 não " +
      "remove nada, porque a 0292 não está lá, e por isso este gate é verde lá. O buraco " +
      "só existe na árvore em que as duas se encontram. A forward-fix é a 0326 " +
      "(`reconciliacao_das_branches_represadas`), que reafirma a UNIÃO medida: os 28 " +
      "valores da 0312 mais o da 0292. O estado FINAL da cadeia tem o valor de volta, " +
      "então nenhum clone fica sem ele. Mesma forma da 0062→0065 acima, 58 dias depois — " +
      "e a lição nova é que represar branch longa reproduz a classe sem ninguém errar.",
  },
  "20260722160000_0062_conversation_snooze.sql::agent_inbox_items_kind_check": {
    valores: ["followup_dead"],
    porque:
      "A PRIMEIRA instância desta mesma classe, de 2026-07-22: a 0062 reconstruiu a " +
      "constraint com a lista de antes da 0057 e perdeu `followup_dead`. Foi notada e " +
      "reparada um dia depois pela 0065, cujo nome é literalmente " +
      "`reconcile_inbox_kind_check` — o estado FINAL da cadeia tem o valor de volta, " +
      "então nenhum clone atual está quebrado por isto. Fica liberado como registro " +
      "histórico, não como dívida: editar a 0062 é proibido (migration aplicada não se " +
      "edita) e a 0065 já é a forward-fix. Que a classe tenha reincidido 15 dias depois, " +
      "na 0129, é a razão de este teste existir.",
  },
  "20260807180000_0129_midia_nao_lida.sql::agent_inbox_items_kind_check": {
    valores: ["contact_proposal_expired", "other", "promise_unfulfilled"],
    porque:
      "A REINCIDÊNCIA, de 2026-08-07: a 0129 acrescentou `midia_nao_lida` a partir de " +
      "uma lista que era verdade antes da 0111 e derrubou três kinds. Ela aplicou " +
      "corretamente a lição da issue #159 (entrar na MESMA constraint, e o comentário " +
      "dela diz isso com todas as letras) e ainda assim reintroduziu o defeito, porque " +
      "aquela lição era sobre BLOCOS e o mecanismo é sobre LISTAS. Reparada pela 0139 " +
      "(`kind_check_completo`), que restaura os 18 valores canônicos. Liberado aqui só " +
      "porque migration aplicada não se edita: o evento é história, a consequência foi " +
      "consertada.",
  },
};


interface Reconstruction {
  arquivo: string;
  constraint: string;
  coluna: string;
  valores: Set<string>;
}

function withoutComments(sql: string): string {
  return sql
    .split("\n")
    .map((row) => {
      const i = row.indexOf("--");
      return i === -1 ? row : row.slice(0, i);
    })
    .join("\n");
}

function reconstructions(file: string, sql: string): Reconstruction[] {
  const limpo = withoutComments(sql);
  const achados: Reconstruction[] = [];
  const re = /add\s+constraint\s+([a-z0-9_]+)\s+check\s*\(\s*([a-z0-9_]+)\s+in\s*\(([^)]*)\)/gi;
  for (const m of limpo.matchAll(re)) {


    const values = new Set([...m[3]!.matchAll(/'([^']*)'/g)].map((v) => v[1]!));
    if (values.size === 0) continue;
    achados.push({ arquivo: file, constraint: m[1]!, coluna: m[2]!, valores: values });
  }
  return achados;
}

function chainOfMigrations(): Reconstruction[] {
  const files = readdirSync(DIR_MIGRATIONS)
    .filter((f) => f.endsWith(".sql"))


    .sort();
  return files.flatMap((f) =>
    reconstructions(f, readFileSync(path.join(DIR_MIGRATIONS, f), "utf8")),
  );
}

describe("the migration chain does not shrink CHECK vocabulary", () => {
  it("finds the reconstructions that exist — positive control of the parser", () => {
    const chain = chainOfMigrations();


    expect(chain.length).toBeGreaterThan(5);
    const kinds = chain.filter((r) => r.constraint === "agent_inbox_items_kind_check");
    expect(kinds.length).toBeGreaterThan(3);


    const isborn = kinds.find((r) => r.valores.has("promise_unfulfilled"));
    expect(isborn, "nenhuma migration declara promise_unfulfilled").toBeTruthy();
  });

  it("each reconstruction repeats everything that the previous one accepted", () => {
    const accumulated = new Map<string, Set<string>>();
    const losses: string[] = [];

    for (const r of chainOfMigrations()) {
      const previous = accumulated.get(r.constraint);
      if (previous !== undefined) {
        const released = REMOVALS_DELIBERATE[`${r.arquivo}::${r.constraint}`]?.valores ?? [];
        const sumiram = [...previous].filter(
          (v) => !r.valores.has(v) && !released.includes(v),
        );
        if (sumiram.length > 0) {
          losses.push(
            `${r.arquivo} reconstrói ${r.constraint} e perde: ${sumiram.sort().join(", ")}`,
          );
        }
      }
      accumulated.set(r.constraint, new Set([...(previous ?? []), ...r.valores]));
    }

    expect(
      losses,
      "Reconstruir uma constraint com uma lista velha apaga valores em silêncio — " +
        "o clone que aplica migrations em ordem para de aceitar o que já aceitava, " +
        "e quem grava captura o 23514 e segue. Repita a lista inteira, ou declare a " +
        "remoção em REMOCOES_DELIBERADAS com o porquê.\n",
    ).toEqual([]);
  });

  it("every removal released has a written justification", () => {
    for (const [key, entry] of Object.entries(REMOVALS_DELIBERATE)) {
      expect(entry.valores.length, `${key} libera nada`).toBeGreaterThan(0);
      expect(
        entry.porque.trim().length,
        `${key} não diz por que o valor saiu`,
      ).toBeGreaterThan(30);
    }
  });
});
