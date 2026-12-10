import { readFileSync } from "node:fs";
import { join } from "node:path";

import { describe, expect, it } from "vitest";

const FILE = join(process.cwd(), ".github/workflows/acolhida.yml");
const ROWS = readFileSync(FILE, "utf8").split("\n");

const EFETIVAS = ROWS.map((l) => (l.trimStart().startsWith("#") ? "" : l));

const indent = (l: string) => l.length - l.trimStart().length;

function blocksRun(): { linha: number; conteudo: string[] }[] {
  const blocks: { linha: number; conteudo: string[] }[] = [];

  for (let i = 0; i < EFETIVAS.length; i++) {
    const m = EFETIVAS[i]!.match(/^(\s*)(?:- )?run:(.*)$/);
    if (!m) continue;

    const inside = indent(EFETIVAS[i]!);
    const rest = m[2]!.trim();


    if (rest !== "" && !/^[|>][-+]?$/.test(rest)) {
      blocks.push({ linha: i + 1, conteudo: [rest] });
      continue;
    }


    const content: string[] = [];
    for (let j = i + 1; j < ROWS.length; j++) {
      const bruta = ROWS[j]!;
      if (bruta.trim() === "") {
        content.push(bruta);
        continue;
      }
      if (indent(bruta) <= inside) break;
      content.push(bruta);
    }
    blocks.push({ linha: i + 1, conteudo: content });
  }

  return blocks;
}


function mapping(key: string, col: number): string[] {
  const i = EFETIVAS.findIndex((l) => new RegExp(`^ {${col}}${key}:\\s*$`).test(l));
  if (i === -1) return [];
  const inside: string[] = [];
  for (let j = i + 1; j < EFETIVAS.length; j++) {
    const l = EFETIVAS[j]!;
    if (l.trim() === "") continue;
    if (indent(l) <= col) break;
    inside.push(l.trim());
  }
  return inside;
}

const runs = blocksRun();
const textOfRuns = runs.flatMap((b) => b.conteudo).join("\n");

describe("welcome: a privileged workflow that does not touch the fork code", () => {
  it("the instrument is alive: finds the job, the `run:` and the interpolations of the file", () => {
    expect(ROWS.length, "linhas lidas de acolhida.yml").toBeGreaterThan(50);
    expect(runs.length, "blocos `run:` recortados").toBe(1);
    expect(runs[0]!.conteudo.length, "linhas dentro do `run:`").toBeGreaterThan(20);
    const inEnv = mapping("env", 8).filter((l) => l.includes("${{"));
    expect(inEnv.length, "interpolações lidas no bloco `env:` do passo").toBeGreaterThanOrEqual(4);
  });

  it("does not download a line of code: none `uses:`, none `ref:`", () => {
    const usos = EFETIVAS.map((l, i) => ({ l, i }))
      .filter(({ l }) => /^\s*(?:- )?uses:/.test(l))
      .map(({ i }) => `acolhida.yml:${i + 1} — ${ROWS[i]!.trim()}`);

    expect(
      usos,
      [
        "Este job roda em `pull_request_target`: contexto da base, com segredos e escrita.",
        "Ele não pode baixar NADA — nem `actions/checkout` (que traria a árvore do fork),",
        "nem action de terceiro (que roda com o mesmo token). Zero `uses:` é a aposta inteira.",
      ].join("\n"),
    ).toEqual([]);

    const refs = EFETIVAS.map((l, i) => ({ l, i }))
      .filter(({ l }) => /^\s*ref:/.test(l))
      .map(({ i }) => `acolhida.yml:${i + 1}`);
    expect(refs, "`ref:` é a chave que aponta um checkout para o código do PR").toEqual([]);

    const headOfPr = EFETIVAS.map((l, i) => ({ l, i }))
      .filter(({ l }) => /pull_request\.head\.(sha|ref)\b/.test(l))
      .map(({ i }) => `acolhida.yml:${i + 1}`);


    expect(headOfPr, "`head.sha`/`head.ref` só existem para ir buscar o código do PR").toEqual(
      [],
    );
  });

  it("the permission is exactly `pull-requests: write` — nothing else", () => {
    const blocks = EFETIVAS.map((l, i) => ({ l, i })).filter(({ l }) => /^\s*permissions:/.test(l));
    expect(blocks.length, "há exatamente um bloco `permissions:` (no topo do arquivo)").toBe(1);
    expect(indent(blocks[0]!.l), "o bloco fica no topo: job novo neste arquivo nasce restrito").toBe(
      0,
    );

    expect(
      mapping("permissions", 0),
      [
        "O escopo deste token mudou. Declarar o bloco zera tudo que não está citado —",
        "então cada linha aqui é um privilégio novo dado a um evento que QUEM É DE FORA",
        "dispara. `contents: write` = commit na main; `actions: write` = aprovar e",
        "re-executar workflow. A acolhida só precisa comentar.",
      ].join("\n"),
    ).toEqual(["pull-requests: write"]);
  });

  it("no PR data goes into `run:` — not even inside shell comments", () => {
    const interpoladas = runs.flatMap((b) =>
      b.conteudo
        .map((l, k) => ({ l, k }))
        .filter(({ l }) => l.includes("${{"))
        .map(({ l, k }) => `acolhida.yml:${b.linha + 1 + k} — ${l.trim()}`),
    );

    expect(
      interpoladas,
      [
        "`${{ }}` dentro de `run:` é substituição de TEXTO feita antes de o shell existir:",
        "o valor vira código-fonte do script. Título, corpo e branch do PR são escolhidos",
        "por quem o abriu. O caminho seguro é `env:` + citação com aspas — que é o que",
        "este workflow faz com o login. Comentário de shell conta: o Actions interpola lá também.",
      ].join("\n"),
    ).toEqual([]);
  });

  it("fires only on `opened`, and only on `pull_request_target`", () => {
    expect(mapping("on", 0)).toEqual(["pull_request_target:", "types: [opened]"]);
  });

  it("only accepts fork PR, and does not speak for the forks of this repository", () => {
    const condition = EFETIVAS.filter((l) => /^ {4}if:/.test(l)).join("");
    expect(condition).toContain(
      "github.event.pull_request.head.repo.full_name != github.repository",
    );


    expect(condition).toContain("github.repository_owner == 'melgarafael'");
  });

  it("read the comments and give up if the conversation has already started — BEFORE posting", () => {
    const content = runs[0]!.conteudo;
    const iReading = content.findIndex((l) => /gh api .*\/comments/.test(l));
    const iAncora = content.findIndex((l) => /grep -qF 'triagem-de-pr:v1:'/.test(l));
    const iPost = content.findIndex((l) => /--method POST/.test(l));

    expect(iReading, "o job lista os comentários existentes").toBeGreaterThanOrEqual(0);
    expect(iAncora, "o job procura a âncora da triagem").toBeGreaterThanOrEqual(0);
    expect(iPost, "o job posta o comentário").toBeGreaterThanOrEqual(0);



    expect(iReading, "listar vem antes de procurar a âncora").toBeLessThan(iAncora);
    expect(iAncora, "procurar a âncora vem antes de postar").toBeLessThan(iPost);



    expect(textOfRuns).toContain("<!-- triagem-de-pr:v1:pass=1 -->");
  });

  it("the message keeps saying all three things, and none of them evaluate the PR", () => {
    expect(
      textOfRuns,
      "a mensagem diz onde olhar o CI: os checks `Required` do próprio PR",
    ).toMatch(/trava o merge[\s\S]*?Required/);
    expect(textOfRuns, "os workflows podem estar parados esperando liberação").toMatch(
      /esperando[\s\S]*?libera/,
    );
    expect(textOfRuns, "e quando vem o veredito — a promessa que este arquivo faz").toContain(
      "um dia útil",
    );
  });
});
