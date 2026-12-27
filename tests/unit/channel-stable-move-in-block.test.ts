import { readFileSync } from "node:fs";
import { join } from "node:path";

import { describe, expect, it } from "vitest";

const ROOT = process.cwd();
const publish = readFileSync(join(ROOT, ".github/workflows/publish-image.yml"), "utf8");
const release = readFileSync(join(ROOT, ".github/workflows/release.yml"), "utf8");

function job(yml: string, name: string): string {
  const rows = yml.split("\n");
  const iJobs = rows.findIndex((l) => /^jobs:\s*$/.test(l));
  if (iJobs === -1) return "";
  const i = rows.findIndex((l, n) => n > iJobs && l === `  ${name}:`);
  if (i === -1) return "";
  const end = rows.findIndex((l, n) => n > i && /^ {2}[A-Za-z0-9_-]+:\s*$/.test(l));
  return rows.slice(i, end === -1 ? undefined : end).join("\n");
}


function body(yml: string, name: string): string {
  const t = job(yml, name);
  expect(t, `o job \`${name}\` sumiu de publish-image.yml/release.yml`).not.toBe("");
  return t
    .split("\n")
    .filter((l) => !l.trimStart().startsWith("#"))
    .join("\n");
}

function imagesOfMatriz(): string[] {
  const t = job(publish, "build-and-push");
  const block = /matrix:\s*\n\s+include:\s*\n([\s\S]*?)(?=\n {4}steps:)/.exec(t)?.[1] ?? "";
  return [...block.matchAll(/^\s*-\s+name:\s*([A-Za-z0-9._-]+)\s*$/gm)]
    .map((m) => m[1]!)
    .sort();
}


function imagesOfLacos(t: string): string[][] {
  return [...t.matchAll(/for\s+img\s+in\s+([^;]+);\s*do/g)].map((m) =>
    m[1]!
      .trim()
      .split(/\s+/)
      .filter(Boolean)
      .sort(),
  );
}

const IMAGES = imagesOfMatriz();

describe("channel `stable` moves in block", () => {
  it("the instrument is alive: it sees the jobs and derives images from the matrix", () => {


    expect(job(publish, "build-and-push")).not.toBe("");
    expect(job(publish, "imagens-ok")).not.toBe("");
    expect(job(publish, "build-and-push")).toContain("matrix:");
    expect(
      IMAGES.length,
      "não consegui extrair nenhuma imagem da matriz build-and-push",
    ).toBeGreaterThan(0);
    expect(new Set(IMAGES).size, "a matriz declara nome de imagem duplicado").toBe(IMAGES.length);
  });

  it("no image moves the channel alone within the matrix", () => {
    const rows = body(publish, "build-and-push")
      .split("\n")
      .filter((l) => l.includes("value=stable"));
    expect(
      rows,
      "`stable` de volta na matriz: cada imagem volta a mover o canal sem saber das irmãs",
    ).toEqual([]);
  });

  it("the promotion job waits for the build, the app to boot AND the background images — not one less", () => {
    const needs = /needs:\s*\[([^\]]*)\]/.exec(body(publish, "promover-stable"))?.[1];
    expect(needs, "o job de promoção não declara `needs`").toBeDefined();


    expect(needs?.split(",").map((s) => s.trim()).sort()).toEqual([
      "build-and-push",
      "imagem-do-app-sobe",
      "imagens-de-fundo-sobem",


      "juntar-manifestos",
    ]);
  });

  it("the promotion does NOT run with `always()` — this would make it promote over a failed sister", () => {
    expect(body(publish, "promover-stable")).not.toMatch(/always\(\)/);
  });

  it("the promotion covers exactly the matrix images, when checking and moving", () => {
    const lacos = imagesOfLacos(body(publish, "promover-stable"));
    expect(
      lacos,
      "o job promover-stable deve ter dois `for img in ...`: conferir o conjunto, depois mover",
    ).toHaveLength(2);
    for (const [i, images] of lacos.entries()) {
      expect(images, `o laço #${i + 1} de promover-stable divergiu da matriz build-and-push`).toEqual(
        IMAGES,
      );
    }
  });

  it("every platform conference comes BEFORE the first pointer moved", () => {


    const t = body(publish, "promover-stable");
    const firstMove = t.indexOf("imagetools create");
    const lastCheck = t.lastIndexOf("manifesto_tem_plataforma");
    expect(firstMove, "o job não move o canal").toBeGreaterThan(-1);
    expect(lastCheck, "o job não confere plataforma nenhuma").toBeGreaterThan(-1);
    expect(
      lastCheck,
      "há `manifesto_tem_plataforma` depois do primeiro `imagetools create`: o canal pode mover pela metade",
    ).toBeLessThan(firstMove);
  });

  it("the promotion REAPOINTS the published manifesto, never reconstructs", () => {
    expect(body(publish, "promover-stable")).toMatch(/imagetools create/);
  });

  it("the channel only moves on a `vX.Y.Z` tag push", () => {
    const cond = / {4}if:\s*(.+)/.exec(body(publish, "promover-stable"))?.[1] ?? "";
    expect(cond).toContain("github.event_name == 'push'");
    expect(cond).toContain("github.ref_type == 'tag'");
    expect(cond).toContain("startsWith(github.ref_name, 'v')");
  });

  it("the promotion states the privilege it uses, in the smallest scope", () => {
    expect(body(publish, "promover-stable")).toMatch(/^ {6}packages: write$/m);
  });
});

describe("the cut of the release checks the CHANNEL, not just the existence of the version", () => {
  it("the two ties in the release exactly cover the images in the matrix", () => {
    const lacos = imagesOfLacos(body(release, "cortar-tag"));
    expect(
      lacos,
      "cortar-tag deve ter dois `for img in ...`: publicação da versão e conferência do stable",
    ).toHaveLength(2);
    for (const [i, images] of lacos.entries()) {
      expect(
        images,
        `o laço de imagens #${i + 1} de cortar-tag divergiu da matriz build-and-push`,
      ).toEqual(IMAGES);
    }
  });

  it("compares DIGEST — `stable` and version must be the same manifest", () => {
    const t = body(release, "cortar-tag");
    expect(t, "a conferência não lê digest: `200` na tag `stable` é satisfeito desde a 1.11.0").toContain(
      "docker-content-digest",
    );
    expect(t, "a conferência não olha o canal `stable`").toContain("stable");
    expect(t).toMatch(/::error::/);
  });
});
