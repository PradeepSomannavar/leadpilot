import { readdirSync, readFileSync } from "node:fs";
import { join } from "node:path";

import { describe, expect, it } from "vitest";

const DIR_WORKFLOWS = join(process.cwd(), ".github/workflows");
const ACTION = join(process.cwd(), ".github/actions/preparar-node/action.yml");

const CEILINGS: Record<string, { minutos: number; razao: string }> = {
  "ci.yml::verify-parte": {
    minutos: 15,
    razao:
      "a suíte foi repartida em partes (#1185 via #1190; três de unit desde 22/09/2026, e uma quarta só de cercas+kit desde 08/10/2026); cada parte roda uma fatia de uma suíte " +
      "que custava 649s de unit num verde. 15 é guarda de travamento; quem denuncia crescimento " +
      "é o passo `Orçamento de tempo do verify-parte` (12 min por parte, medido em 19/09)",
  },
  "ci.yml::invariants-majors": {
    minutos: 45,
    razao:
      "a perna deixou de ser UMA passada: agora é `test:db` + `test:db:update`, e cada uma sobe " +
      "Postgres e aplica o baseline (p90 medido de uma passada: 325s). O 30 era DECLARADO, não " +
      "medido. Em 10/11/2026 ele passou a cortar por relógio: pg15 e pg17 cancelados aos 30 min, " +
      "também na `main`, e o #3590, pronto e provado pela tela, cortado três vezes seguidas. " +
      "45 com ok do dono (doc de decisão 302). Se voltar a bater no teto, a pergunta é por que a " +
      "passada cresceu, não subir de novo",
  },
};

const BUDGETS: Record<string, { minutos: number; razao: string }> = {
  "ci.yml::verify-parte": {
    minutos: 12,
    razao:
      "MEDIDO em 19/09/2026 sobre todos os jobs `verify-parte` das 240 rodadas completas de " +
      "ci.yml criadas depois de as partes entrarem na main (18/09 18:37Z): n=286 que EXECUTARAM " +
      "(260 success + 26 failure) — min 0,9 · mediana 7,2 · p90 8,6 · p95 8,8 · MÁX 9,6; ZERO " +
      "acima de 10. Parte 1/2 (cercas+typecheck+lint) mediana 8,3 · máx 9,6; parte 2/2 (kit " +
      "bash) mediana 7,0 · máx 7,5. O 12 é máx+2,4, com 3 min até o teto de 15 — o detector " +
      "dispara ANTES do corte, que é o que faz chegar `::error::` legível em vez de `cancelled` " +
      "mudo. Os 100 `cancelled` do intervalo foram CLASSIFICADOS, não descartados em silêncio: " +
      "87 com zero passos (morreram na fila de runner, nunca rodaram) e 13 cortados por push " +
      "novo, o mais longo com 6,5 min — NENHUM morreu no teto, então a amostra não é censurada. " +
      "⚠️ LIÇÃO DE MÉTODO, que vale mais que o número: teto e orçamento CENSURAM a medição que " +
      "os calibra. Os valores anteriores deste campo (16, depois 19) saíram de `pior sucesso " +
      "14,9` medido sob um teto de 15, e sob aquele teto o job que passaria de 15 morria e " +
      "entrava em `cancelled`, não em `success` — era a distribuição dos SOBREVIVENTES tratada " +
      "como a distribuição dos jobs. Depois de mexer em qualquer um dos dois, ESPERE a " +
      "distribuição nova, CLASSIFIQUE os `cancelled` e só então recalibre — nunca antes",
  },
};

interface Row {
  arquivo: string;
  n: number;
  texto: string;
}

function rowsEfetivas(dir: string, files: string[]): Row[] {
  return files.flatMap((file) =>
    readFileSync(join(dir, file), "utf8")
      .split("\n")
      .map((text, i) => ({ arquivo: file, n: i + 1, texto: text }))


      .filter((l) => !l.texto.trimStart().startsWith("#")),
  );
}

function workflows(): string[] {
  return readdirSync(DIR_WORKFLOWS).filter((f) => f.endsWith(".yml") || f.endsWith(".yaml"));
}

describe("the CI preamble does not eat into the testing budget", () => {
  it("the instrument is alive: find the workflows and uses of the action", () => {

    const files = workflows();
    expect(files.length, "workflows em .github/workflows").toBeGreaterThanOrEqual(4);

    const usos = rowsEfetivas(DIR_WORKFLOWS, files).filter((l) =>
      /uses:\s*\.\/\.github\/actions\/preparar-node\s*$/.test(l.texto),
    );
    expect(usos.length, "pontos que usam ./.github/actions/preparar-node").toBeGreaterThanOrEqual(6);
  });

  it("no workflow installs pnpm outside of the prepared action", () => {
    const crus = rowsEfetivas(DIR_WORKFLOWS, workflows())
      .filter((l) => /uses:\s*pnpm\/action-setup/.test(l.texto))
      .map((l) => `${l.arquivo}:${l.n}`);

    expect(
      crus,
      "trio cru de volta: esse passo já cancelou 17 execuções do `verify` por relógio — use ./.github/actions/preparar-node",
    ).toEqual([]);
  });

  it("every use of the action carries its time limit", () => {
    const withoutCeiling: string[] = [];
    for (const file of workflows()) {
      const rows = readFileSync(join(DIR_WORKFLOWS, file), "utf8").split("\n");
      rows.forEach((text, i) => {
        if (!/uses:\s*\.\/\.github\/actions\/preparar-node\s*$/.test(text)) return;


        const indent = text.length - text.trimStart().length;
        let end = rows.length;
        for (let j = i + 1; j < rows.length; j++) {
          const l = rows[j]!;
          if (l.trim() === "") continue;
          const r = l.length - l.trimStart().length;
          if (r <= indent) {
            end = j;
            break;
          }
        }
        const body = rows.slice(i + 1, end).filter((l) => !l.trimStart().startsWith("#"));
        if (!body.some((l) => /^\s+timeout-minutes:\s*\d+\s*$/.test(l))) {
          withoutCeiling.push(`${file}:${i + 1}`);
        }
      });
    }

    expect(
      withoutCeiling,
      "uso sem timeout-minutes: sem o cinto, um dia de cache frio volta a consumir o orçamento dos testes",
    ).toEqual([]);
  });

  it("the ceiling of jobs that run the suite does not rise without a written reason", () => {
    const text = readFileSync(join(DIR_WORKFLOWS, "ci.yml"), "utf8");
    const achados: Record<string, number> = {};
    const re = /^ {2}([A-Za-z0-9_-]+):\s*$/gm;
    for (const m of text.matchAll(re)) {
      const body = text.slice(m.index! + m[0].length, m.index! + m[0].length + 400);
      const ceiling = body.match(/^ {4}timeout-minutes:\s*(\d+)\s*$/m);
      if (ceiling) achados[`ci.yml::${m[1]!}`] = Number(ceiling[1]);
    }


    expect(Object.keys(achados).sort(), "jobs de ci.yml com teto declarado").toEqual(
      Object.keys(CEILINGS).sort(),
    );

    for (const [key, { minutos: minutes, razao: reason }] of Object.entries(CEILINGS)) {
      expect(
        achados[key],
        `${key}: o teto mudou. Subir troca vermelho honesto por CI que engorda em silêncio — razão em vigor: ${reason}`,
      ).toBe(minutes);
    }
  });

  it("the budget declared in ci.yml is that of the map (anti-drift ratchet)", () => {
    const text = readFileSync(join(DIR_WORKFLOWS, "ci.yml"), "utf8");
    const achados: Record<string, number> = {};
    const re = /name: Orçamento de tempo do ([\w-]+)\n(?:.*\n)*?\s+ORCAMENTO_MIN: "(\d+)"/g;
    for (const m of text.matchAll(re)) achados[`ci.yml::${m[1]!}`] = Number(m[2]!);



    expect(
      Object.keys(achados).sort(),
      "nenhum ORCAMENTO_MIN encontrado no ci.yml — o passo mudou de nome e esta catraca cegou",
    ).toEqual(Object.keys(BUDGETS).sort());

    for (const [key, { minutos: minutes, razao: reason }] of Object.entries(BUDGETS)) {
      expect(
        achados[key],
        `${key}: o orçamento mudou. Ele é o DETECTOR de crescimento — razão em vigor: ${reason}`,
      ).toBe(minutes);
    }
  });

  it("the budget applies to ALL parts of the matrix, not just one", () => {
    const rows = readFileSync(join(DIR_WORKFLOWS, "ci.yml"), "utf8").split("\n");
    const i = rows.findIndex((l) => /^\s+- name: Orçamento de tempo do [\w-]+\s*$/.test(l));



    expect(i, "o passo do orçamento não foi encontrado no ci.yml — esta guarda cegou").toBeGreaterThanOrEqual(0);

    const indent = rows[i]!.length - rows[i]!.trimStart().length;
    let end = rows.length;
    for (let j = i + 1; j < rows.length; j++) {
      const l = rows[j]!;
      if (l.trim() === "") continue;
      if (l.length - l.trimStart().length <= indent) {
        end = j;
        break;
      }
    }
    const body = rows.slice(i, end).filter((l) => !l.trimStart().startsWith("#"));

    expect(
      body.some((l) => /^\s+ORCAMENTO_MIN:/.test(l)),
      "o ORCAMENTO_MIN saiu deste passo — a busca por nome deixou de encontrar o número",
    ).toBe(true);

    const conditions = body.filter((l) => /^\s+if:/.test(l)).map((l) => l.trim());
    expect(
      conditions.filter((c) => c.includes("matrix")),
      "o passo do orçamento ficou preso a uma parte da matrix: a outra roda sem detector de crescimento",
    ).toEqual([]);
  });

  it("the budget is LESS than the ceiling — otherwise the detector will never go off", () => {
    for (const [key, { minutos: minutes }] of Object.entries(BUDGETS)) {
      const ceiling = CEILINGS[key]?.minutos;
      expect(ceiling, `${key}: há orçamento declarado e nenhum teto para comparar`).toBeDefined();
      expect(
        minutes,
        `${key}: orçamento ${minutes} >= teto ${ceiling}. O job morre no teto antes de o ` +
          "orçamento rodar, e o vermelho volta a chegar como `cancelled`.",
      ).toBeLessThan(ceiling!);
    }
  });

  it("verify's split covers each file once: --shard and `if:` match the matrix", () => {
    const text = readFileSync(join(DIR_WORKFLOWS, "ci.yml"), "utf8");
    const start = text.indexOf("\n  verify-parte:\n");
    expect(start, "o job verify-parte sumiu do ci.yml — esta guarda cegou").toBeGreaterThan(-1);
    const rest = text.slice(start + 1);
    const end = rest.slice(1).search(/\n {2}[\w-]+:\n/);
    const job = (end === -1 ? rest : rest.slice(0, end + 1))
      .split("\n")
      .filter((l) => !l.trimStart().startsWith("#"))
      .join("\n");

    const parts = job.match(/^\s+parte: \[([\d, ]+)\]\s*$/m)?.[1]?.split(",").map(Number);
    expect(parts, "a matrix `parte: [...]` não foi encontrada").toBeDefined();
    expect(parts, "as partes têm de ser 1..N, sem buraco").toEqual(parts!.map((_, i) => i + 1));


    const stepUnit = job.match(/^\s+- name: Unit tests[^\n]*\n((?:(?!\s+- (?:name|uses):)[^\n]*\n)*)/m)?.[1];
    expect(stepUnit, "o passo `Unit tests` não foi encontrado — esta guarda cegou").toBeDefined();
    const conditionUnit = stepUnit!.match(/^\s+if: (.*)$/m)?.[1] ?? "";
    const excluded = [...conditionUnit.matchAll(/matrix\.parte != (\d+)/g)].map((m) => Number(m[1]));
    expect(
      conditionUnit.replace(/\s*matrix\.parte != \d+\s*(&&\s*)?/g, "").trim(),
      "o `if:` do passo de unit só pode EXCLUIR partes (`matrix.parte != N`): outra condição o pula sem a conta abaixo ver",
    ).toBe("");
    const withUnit = parts!.filter((n) => !excluded.includes(n));
    expect(
      withUnit,
      "as partes que rodam unit têm de ser 1..N: `--shard=${{ matrix.parte }}/N` só cobre a suíte se a parte for o índice do shard",
    ).toEqual(withUnit.map((_, i) => i + 1));

    const shards = [...job.matchAll(/--shard=\$\{\{ matrix\.parte \}\}\/(\d+)/g)].map((m) => Number(m[1]));
    expect(shards, "o passo de unit tem de recortar com --shard=${{ matrix.parte }}/N, N = partes que rodam unit").toEqual([
      withUnit.length,
    ]);

    const alvos = [...job.matchAll(/matrix\.parte [!=]= (\d+)/g)].map((m) => Number(m[1]));
    expect(alvos.length, "nenhum `if: matrix.parte == N` — o regex cegou").toBeGreaterThan(0);
    expect(alvos.filter((n) => !parts!.includes(n)), "passo preso a uma parte que não existe").toEqual([]);
  });

  it("the prepared action takes the npm registry off the critical path", () => {
    const a = readFileSync(ACTION, "utf8")
      .split("\n")
      .filter((l) => !l.trimStart().startsWith("#"))
      .join("\n");

    expect(a, "cache do npm ausente: sem ele o self-installer volta a ir ao registry").toMatch(
      /uses:\s*actions\/cache@v\d[\s\S]*?path:\s*~\/\.npm/,
    );
    expect(a, "sem prefer-offline o cache não é usado: npm revalida no registry").toMatch(
      /npm_config_prefer_offline:\s*['"]?true/,
    );
    expect(a, "a versão do pnpm tem de entrar na chave do cache").toMatch(
      /key:[^\n]*steps\.pino\.outputs\.versao/,
    );
  });
});
