import { readFileSync } from "node:fs";
import { join } from "node:path";

import { describe, expect, it } from "vitest";

const ROOT = process.cwd();
const publish = readFileSync(join(ROOT, ".github/workflows/publish-image.yml"), "utf8");
const common = readFileSync(join(ROOT, "hostgator-setup-kit/_common.sh"), "utf8");
const manifestos = readFileSync(join(ROOT, "hostgator-setup-kit/_manifests.sh"), "utf8");
const tagOnlyIsbornOfMain = readFileSync(join(ROOT, "tests/unit/tag-only-main-is-created.test.ts"), "utf8");
const packaging = readFileSync(join(ROOT, "tests/unit/packaging-customer-artefato.test.ts"), "utf8");

function job(yml: string, name: string): string {
  const rows = yml.split("\n");
  const iJobs = rows.findIndex((row) => /^jobs:\s*$/.test(row));
  if (iJobs === -1) return "";
  const start = rows.findIndex((row, i) => i > iJobs && row === `  ${name}:`);
  if (start === -1) return "";
  const end = rows.findIndex(
    (row, i) => i > start && /^ {2}[A-Za-z0-9_-]+:\s*$/.test(row),
  );
  return rows.slice(start, end === -1 ? undefined : end).join("\n");
}

function imagesOfMatriz(yml = publish): string[] {
  const body = job(yml, "build-and-push");
  const block = /matrix:\s*\n\s+include:\s*\n([\s\S]*?)(?=\n {4}steps:)/.exec(body)?.[1] ?? "";
  return [...block.matchAll(/^\s*-\s+name:\s*([A-Za-z0-9._-]+)\s*$/gm)]
    .map((match) => match[1]!)
    .sort();
}

function wordsOfList(text: string): string[] {
  return text
    .trim()
    .split(/\s+/)
    .filter(Boolean)
    .sort();
}

function stringsDoArray(text: string): string[] {
  return [...text.matchAll(/["']([^"']+)["']/g)].map((match) => match[1]!).sort();
}

function imagesDoKit(): string[] {
  const body = /trio_publicado\(\)\s*\{([\s\S]*?)\n\}/.exec(common)?.[1] ?? "";
  const list = /for\s+i\s+in\s+([^;]+);\s*do/.exec(body)?.[1] ?? "";
  return wordsOfList(list);
}


function imagesDoPreflightArm(): string[] {
  const body = /preflight_imagens_crm\(\)\s*\{([\s\S]*?)\n\}/.exec(manifestos)?.[1] ?? "";
  const list = /for\s+img\s+in\s+([^;]+);\s*do/.exec(body)?.[1] ?? "";
  return wordsOfList(list);
}

function imagesTestOfTag(): string[] {
  const list = /for\s*\(const\s+img\s+of\s+\[([^\]]+)\]\)/.exec(tagOnlyIsbornOfMain)?.[1] ?? "";
  return stringsDoArray(list);
}

function imagesTestOfPackaging(): string[] {
  const list = /for\s*\(const\s+imagem\s+of\s+\[([^\]]+)\]\)/.exec(packaging)?.[1] ?? "";
  return stringsDoArray(list);
}

const IMAGES = imagesOfMatriz();

describe("Docker image lists follow publishing matrix", () => {
  it("the instrument is alive and finds the source of truth", () => {
    expect(job(publish, "build-and-push"), "o job build-and-push sumiu").not.toBe("");
    expect(IMAGES.length, "não consegui extrair imagens da matriz build-and-push").toBeGreaterThan(0);
    expect(new Set(IMAGES).size, "a matriz contém nomes duplicados").toBe(IMAGES.length);
  });

  it("the kit exactly matches all published images", () => {
    expect(
      imagesDoKit(),
      "trio_publicado() divergiu da matriz: uma imagem pode ficar invisível para install/update",
    ).toEqual(IMAGES);
    expect(
      imagesDoPreflightArm(),
      "preflight_imagens_crm() divergiu da matriz: o pré-voo ARM64 deixaria uma imagem sem sonda",
    ).toEqual(IMAGES);
  });

  it("tag creation guard uses exactly the published images", () => {
    expect(
      imagesTestOfTag(),
      "tag-so-nasce-da-main ficou com uma cópia diferente da matriz de imagens",
    ).toEqual(IMAGES);
  });

  it("customer artifact safekeeping uses exactly the published images", () => {
    expect(
      imagesTestOfPackaging(),
      "packaging-artefato-do-cliente ficou com uma cópia diferente da matriz de imagens",
    ).toEqual(IMAGES);
  });
});
