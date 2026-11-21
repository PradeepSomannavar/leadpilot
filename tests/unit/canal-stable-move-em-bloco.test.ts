import { readFileSync } from "node:fs";
import { join } from "node:path";

import { describe, expect, it } from "vitest";

const RAIZ = process.cwd();
const publish = readFileSync(join(RAIZ, ".github/workflows/publish-image.yml"), "utf8");
const release = readFileSync(join(RAIZ, ".github/workflows/release.yml"), "utf8");

function job(yml: string, nome: string): string {
  const linhas = yml.split("\n");
  const iJobs = linhas.findIndex((l) => /^jobs:\s*$/.test(l));
  if (iJobs === -1) return "";
  const i = linhas.findIndex((l, n) => n > iJobs && l === `  ${nome}:`);
  if (i === -1) return "";
  const fim = linhas.findIndex((l, n) => n > i && /^ {2}[A-Za-z0-9_-]+:\s*$/.test(l));
  return linhas.slice(i, fim === -1 ? undefined : fim).join("\n");
}

/** O mesmo corpo, sem os comentários. */
function corpo(yml: string, nome: string): string {
  const t = job(yml, nome);
  expect(t, `o job \`${nome}\` sumiu de publish-image.yml/release.yml`).not.toBe("");
  return t
    .split("\n")
    .filter((l) => !l.trimStart().startsWith("#"))
    .join("\n");
}

function imagensDaMatriz(): string[] {
  const t = job(publish, "build-and-push");
  const bloco = /matrix:\s*\n\s+include:\s*\n([\s\S]*?)(?=\n {4}steps:)/.exec(t)?.[1] ?? "";
  return [...bloco.matchAll(/^\s*-\s+name:\s*([A-Za-z0-9._-]+)\s*$/gm)]
    .map((m) => m[1]!)
    .sort();
}

/** Todos os `for img in ...; do` de um corpo de job, como conjuntos ordenados. */
function imagensDosLacos(t: string): string[][] {
  return [...t.matchAll(/for\s+img\s+in\s+([^;]+);\s*do/g)].map((m) =>
    m[1]!
      .trim()
      .split(/\s+/)
      .filter(Boolean)
      .sort(),
  );
}

const IMAGENS = imagensDaMatriz();

describe("o canal `stable` move em bloco", () => {
  it("o instrumento está vivo: enxerga os jobs e deriva imagens da matriz", () => {
    // Controle positivo. Sem ele, um helper que parou de casar devolve ""/[] e
    // asserções de ausência poderiam passar por vacuidade — vigiando nada.
    expect(job(publish, "build-and-push")).not.toBe("");
    expect(job(publish, "imagens-ok")).not.toBe("");
    expect(job(publish, "build-and-push")).toContain("matrix:");
    expect(
      IMAGENS.length,
      "não consegui extrair nenhuma imagem da matriz build-and-push",
    ).toBeGreaterThan(0);
    expect(new Set(IMAGENS).size, "a matriz declara nome de imagem duplicado").toBe(IMAGENS.length);
  });

  it("nenhuma imagem move o canal sozinha dentro da matriz", () => {
    const linhas = corpo(publish, "build-and-push")
      .split("\n")
      .filter((l) => l.includes("value=stable"));
    expect(
      linhas,
      "`stable` de volta na matriz: cada imagem volta a mover o canal sem saber das irmãs",
    ).toEqual([]);
  });

  it("o job de promoção espera o build, o boot do app E as imagens de fundo — nem uma a menos", () => {
    const needs = /needs:\s*\[([^\]]*)\]/.exec(corpo(publish, "promover-stable"))?.[1];
    expect(needs, "o job de promoção não declara `needs`").toBeDefined();
    // Conjunto exato, não `toContain`: exigir a presença de um deixaria remover
    // o outro, e é a remoção que reabre o buraco.
    expect(needs?.split(",").map((s) => s.trim()).sort()).toEqual([
      "build-and-push",
      "imagem-do-app-sobe",
      "imagens-de-fundo-sobem",
      // #1938: `stable` copia o índice multi-arquitetura, que só existe depois
      // que as duas pernas de cada imagem foram unidas.
      "juntar-manifestos",
    ]);
  });

  it("a promoção NÃO roda com `always()` — isso a faria promover por cima de uma irmã que falhou", () => {
    expect(corpo(publish, "promover-stable")).not.toMatch(/always\(\)/);
  });

  it("a promoção cobre exatamente as imagens da matriz, ao conferir e ao mover", () => {
    const lacos = imagensDosLacos(corpo(publish, "promover-stable"));
    expect(
      lacos,
      "o job promover-stable deve ter dois `for img in ...`: conferir o conjunto, depois mover",
    ).toHaveLength(2);
    for (const [i, imagens] of lacos.entries()) {
      expect(imagens, `o laço #${i + 1} de promover-stable divergiu da matriz build-and-push`).toEqual(
        IMAGENS,
      );
    }
  });

  it("toda conferência de plataforma vem ANTES do primeiro ponteiro movido", () => {
    // Conferir dentro do laço que move faz uma falha na 3ª imagem deixar a 1ª e
    // a 2ª já em `stable` — o canal dividido da #488, agora por erro de rede.
    const t = corpo(publish, "promover-stable");
    const primeiroMove = t.indexOf("imagetools create");
    const ultimaConferencia = t.lastIndexOf("manifesto_tem_plataforma");
    expect(primeiroMove, "o job não move o canal").toBeGreaterThan(-1);
    expect(ultimaConferencia, "o job não confere plataforma nenhuma").toBeGreaterThan(-1);
    expect(
      ultimaConferencia,
      "há `manifesto_tem_plataforma` depois do primeiro `imagetools create`: o canal pode mover pela metade",
    ).toBeLessThan(primeiroMove);
  });

  it("a promoção REAPONTA o manifesto publicado, nunca reconstrói", () => {
    expect(corpo(publish, "promover-stable")).toMatch(/imagetools create/);
  });

  it("o canal só se move num push de tag `vX.Y.Z`", () => {
    const cond = / {4}if:\s*(.+)/.exec(corpo(publish, "promover-stable"))?.[1] ?? "";
    expect(cond).toContain("github.event_name == 'push'");
    expect(cond).toContain("github.ref_type == 'tag'");
    expect(cond).toContain("startsWith(github.ref_name, 'v')");
  });

  it("a promoção declara o privilégio que ela usa, no menor escopo", () => {
    expect(corpo(publish, "promover-stable")).toMatch(/^ {6}packages: write$/m);
  });
});

describe("o corte da release confere o CANAL, não só a existência da versão", () => {
  it("os dois laços da release cobrem exatamente as imagens da matriz", () => {
    const lacos = imagensDosLacos(corpo(release, "cortar-tag"));
    expect(
      lacos,
      "cortar-tag deve ter dois `for img in ...`: publicação da versão e conferência do stable",
    ).toHaveLength(2);
    for (const [i, imagens] of lacos.entries()) {
      expect(
        imagens,
        `o laço de imagens #${i + 1} de cortar-tag divergiu da matriz build-and-push`,
      ).toEqual(IMAGENS);
    }
  });

  it("compara DIGEST — `stable` e a versão têm de ser o mesmo manifesto", () => {
    const t = corpo(release, "cortar-tag");
    expect(t, "a conferência não lê digest: `200` na tag `stable` é satisfeito desde a 1.11.0").toContain(
      "docker-content-digest",
    );
    expect(t, "a conferência não olha o canal `stable`").toContain("stable");
    expect(t).toMatch(/::error::/);
  });
});
