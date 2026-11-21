import { readdirSync, readFileSync } from "node:fs";
import { join } from "node:path";

import { describe, expect, it } from "vitest";

const DIR_WORKFLOWS = join(process.cwd(), ".github/workflows");
const ACTION = join(process.cwd(), ".github/actions/preparar-node/action.yml");

const TETOS: Record<string, { minutos: number; razao: string }> = {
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

const ORCAMENTOS: Record<string, { minutos: number; razao: string }> = {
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

interface Linha {
  arquivo: string;
  n: number;
  texto: string;
}

function linhasEfetivas(dir: string, arquivos: string[]): Linha[] {
  return arquivos.flatMap((arquivo) =>
    readFileSync(join(dir, arquivo), "utf8")
      .split("\n")
      .map((texto, i) => ({ arquivo, n: i + 1, texto }))
      // Comentário não conta: estes arquivos comentam longamente sobre
      // `pnpm/action-setup` e não pode ser o comentário a satisfazer o gate.
      .filter((l) => !l.texto.trimStart().startsWith("#")),
  );
}

function workflows(): string[] {
  return readdirSync(DIR_WORKFLOWS).filter((f) => f.endsWith(".yml") || f.endsWith(".yaml"));
}

describe("o preâmbulo do CI não come o orçamento dos testes", () => {
  it("o instrumento está vivo: acha os workflows e os usos da action", () => {
    // Controle positivo das três asserções seguintes.
    const arquivos = workflows();
    expect(arquivos.length, "workflows em .github/workflows").toBeGreaterThanOrEqual(4);

    const usos = linhasEfetivas(DIR_WORKFLOWS, arquivos).filter((l) =>
      /uses:\s*\.\/\.github\/actions\/preparar-node\s*$/.test(l.texto),
    );
    expect(usos.length, "pontos que usam ./.github/actions/preparar-node").toBeGreaterThanOrEqual(6);
  });

  it("nenhum workflow instala pnpm por fora da action preparada", () => {
    const crus = linhasEfetivas(DIR_WORKFLOWS, workflows())
      .filter((l) => /uses:\s*pnpm\/action-setup/.test(l.texto))
      .map((l) => `${l.arquivo}:${l.n}`);

    expect(
      crus,
      "trio cru de volta: esse passo já cancelou 17 execuções do `verify` por relógio — use ./.github/actions/preparar-node",
    ).toEqual([]);
  });

  it("todo uso da action carrega o seu teto de tempo", () => {
    const semTeto: string[] = [];
    for (const arquivo of workflows()) {
      const linhas = readFileSync(join(DIR_WORKFLOWS, arquivo), "utf8").split("\n");
      linhas.forEach((texto, i) => {
        if (!/uses:\s*\.\/\.github\/actions\/preparar-node\s*$/.test(texto)) return;
        // O passo vai até a próxima linha que abre outro item de lista (`- `)
        // no mesmo recuo, ou até o fim do arquivo.
        const recuo = texto.length - texto.trimStart().length;
        let fim = linhas.length;
        for (let j = i + 1; j < linhas.length; j++) {
          const l = linhas[j]!;
          if (l.trim() === "") continue;
          const r = l.length - l.trimStart().length;
          if (r <= recuo) {
            fim = j;
            break;
          }
        }
        const corpo = linhas.slice(i + 1, fim).filter((l) => !l.trimStart().startsWith("#"));
        if (!corpo.some((l) => /^\s+timeout-minutes:\s*\d+\s*$/.test(l))) {
          semTeto.push(`${arquivo}:${i + 1}`);
        }
      });
    }

    expect(
      semTeto,
      "uso sem timeout-minutes: sem o cinto, um dia de cache frio volta a consumir o orçamento dos testes",
    ).toEqual([]);
  });

  it("o teto dos jobs que rodam a suíte não sobe sem razão escrita", () => {
    const texto = readFileSync(join(DIR_WORKFLOWS, "ci.yml"), "utf8");
    const achados: Record<string, number> = {};
    const re = /^ {2}([A-Za-z0-9_-]+):\s*$/gm;
    for (const m of texto.matchAll(re)) {
      const corpo = texto.slice(m.index! + m[0].length, m.index! + m[0].length + 400);
      const teto = corpo.match(/^ {4}timeout-minutes:\s*(\d+)\s*$/m);
      if (teto) achados[`ci.yml::${m[1]!}`] = Number(teto[1]);
    }

    // Controle positivo: o regex tem de achar os dois jobs de ci.yml.
    expect(Object.keys(achados).sort(), "jobs de ci.yml com teto declarado").toEqual(
      Object.keys(TETOS).sort(),
    );

    for (const [chave, { minutos, razao }] of Object.entries(TETOS)) {
      expect(
        achados[chave],
        `${chave}: o teto mudou. Subir troca vermelho honesto por CI que engorda em silêncio — razão em vigor: ${razao}`,
      ).toBe(minutos);
    }
  });

  it("o orçamento declarado no ci.yml é o do mapa (catraca anti-deriva)", () => {
    const texto = readFileSync(join(DIR_WORKFLOWS, "ci.yml"), "utf8");
    const achados: Record<string, number> = {};
    const re = /name: Orçamento de tempo do ([\w-]+)\n(?:.*\n)*?\s+ORCAMENTO_MIN: "(\d+)"/g;
    for (const m of texto.matchAll(re)) achados[`ci.yml::${m[1]!}`] = Number(m[2]!);

    // Controle de VIVACIDADE: sem ele, um regex que deixasse de casar daria verde
    // por vacuidade — é o modo de falha que derrubou duas entregas em 18/09.
    expect(
      Object.keys(achados).sort(),
      "nenhum ORCAMENTO_MIN encontrado no ci.yml — o passo mudou de nome e esta catraca cegou",
    ).toEqual(Object.keys(ORCAMENTOS).sort());

    for (const [chave, { minutos, razao }] of Object.entries(ORCAMENTOS)) {
      expect(
        achados[chave],
        `${chave}: o orçamento mudou. Ele é o DETECTOR de crescimento — razão em vigor: ${razao}`,
      ).toBe(minutos);
    }
  });

  it("o orçamento vale para TODAS as partes da matrix, não só para uma", () => {
    const linhas = readFileSync(join(DIR_WORKFLOWS, "ci.yml"), "utf8").split("\n");
    const i = linhas.findIndex((l) => /^\s+- name: Orçamento de tempo do [\w-]+\s*$/.test(l));

    // Controle de VIVACIDADE: sem ele, o passo renomeado sumiria da busca e as
    // asserções abaixo passariam por vacuidade.
    expect(i, "o passo do orçamento não foi encontrado no ci.yml — esta guarda cegou").toBeGreaterThanOrEqual(0);

    const recuo = linhas[i]!.length - linhas[i]!.trimStart().length;
    let fim = linhas.length;
    for (let j = i + 1; j < linhas.length; j++) {
      const l = linhas[j]!;
      if (l.trim() === "") continue;
      if (l.length - l.trimStart().length <= recuo) {
        fim = j;
        break;
      }
    }
    const corpo = linhas.slice(i, fim).filter((l) => !l.trimStart().startsWith("#"));

    expect(
      corpo.some((l) => /^\s+ORCAMENTO_MIN:/.test(l)),
      "o ORCAMENTO_MIN saiu deste passo — a busca por nome deixou de encontrar o número",
    ).toBe(true);

    const condicoes = corpo.filter((l) => /^\s+if:/.test(l)).map((l) => l.trim());
    expect(
      condicoes.filter((c) => c.includes("matrix")),
      "o passo do orçamento ficou preso a uma parte da matrix: a outra roda sem detector de crescimento",
    ).toEqual([]);
  });

  it("o orçamento é MENOR que o teto — senão o detector nunca dispara", () => {
    for (const [chave, { minutos }] of Object.entries(ORCAMENTOS)) {
      const teto = TETOS[chave]?.minutos;
      expect(teto, `${chave}: há orçamento declarado e nenhum teto para comparar`).toBeDefined();
      expect(
        minutos,
        `${chave}: orçamento ${minutos} >= teto ${teto}. O job morre no teto antes de o ` +
          "orçamento rodar, e o vermelho volta a chegar como `cancelled`.",
      ).toBeLessThan(teto!);
    }
  });

  it("a divisão do verify cobre cada arquivo uma vez: --shard e `if:` batem com a matrix", () => {
    const texto = readFileSync(join(DIR_WORKFLOWS, "ci.yml"), "utf8");
    const inicio = texto.indexOf("\n  verify-parte:\n");
    expect(inicio, "o job verify-parte sumiu do ci.yml — esta guarda cegou").toBeGreaterThan(-1);
    const resto = texto.slice(inicio + 1);
    const fim = resto.slice(1).search(/\n {2}[\w-]+:\n/);
    const job = (fim === -1 ? resto : resto.slice(0, fim + 1))
      .split("\n")
      .filter((l) => !l.trimStart().startsWith("#"))
      .join("\n");

    const partes = job.match(/^\s+parte: \[([\d, ]+)\]\s*$/m)?.[1]?.split(",").map(Number);
    expect(partes, "a matrix `parte: [...]` não foi encontrada").toBeDefined();
    expect(partes, "as partes têm de ser 1..N, sem buraco").toEqual(partes!.map((_, i) => i + 1));

    // As partes que rodam unit: a matrix MENOS as que o `if:` do passo de unit exclui.
    const passoUnit = job.match(/^\s+- name: Unit tests[^\n]*\n((?:(?!\s+- (?:name|uses):)[^\n]*\n)*)/m)?.[1];
    expect(passoUnit, "o passo `Unit tests` não foi encontrado — esta guarda cegou").toBeDefined();
    const condicaoUnit = passoUnit!.match(/^\s+if: (.*)$/m)?.[1] ?? "";
    const excluidas = [...condicaoUnit.matchAll(/matrix\.parte != (\d+)/g)].map((m) => Number(m[1]));
    expect(
      condicaoUnit.replace(/\s*matrix\.parte != \d+\s*(&&\s*)?/g, "").trim(),
      "o `if:` do passo de unit só pode EXCLUIR partes (`matrix.parte != N`): outra condição o pula sem a conta abaixo ver",
    ).toBe("");
    const comUnit = partes!.filter((n) => !excluidas.includes(n));
    expect(
      comUnit,
      "as partes que rodam unit têm de ser 1..N: `--shard=${{ matrix.parte }}/N` só cobre a suíte se a parte for o índice do shard",
    ).toEqual(comUnit.map((_, i) => i + 1));

    const shards = [...job.matchAll(/--shard=\$\{\{ matrix\.parte \}\}\/(\d+)/g)].map((m) => Number(m[1]));
    expect(shards, "o passo de unit tem de recortar com --shard=${{ matrix.parte }}/N, N = partes que rodam unit").toEqual([
      comUnit.length,
    ]);

    const alvos = [...job.matchAll(/matrix\.parte [!=]= (\d+)/g)].map((m) => Number(m[1]));
    expect(alvos.length, "nenhum `if: matrix.parte == N` — o regex cegou").toBeGreaterThan(0);
    expect(alvos.filter((n) => !partes!.includes(n)), "passo preso a uma parte que não existe").toEqual([]);
  });

  it("a action preparada tira o registry npm do caminho crítico", () => {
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
