import fs from "node:fs";
import path from "node:path";

import { describe, expect, it } from "vitest";

import { INTERNOS } from "@/lib/plataformas-de-anuncio/google/conversions";
import { VERSAO_DA_API_DO_GOOGLE_ADS } from "@/lib/plataformas-de-anuncio/google/versao-da-api";

const ROOT = path.join(__dirname, "..", "..");


const FLOOR_OF_WINDOW_LIVE = 22;

const MODULE_UNIQUE = path.join("lib", "plataformas-de-anuncio", "google", "versao-da-api.ts");
const FOLDER_DO_GOOGLE_ADS = path.join("lib", "plataformas-de-anuncio", "google");
const WHERE_SEARCH = ["app", "lib", "components", "hooks", "workers", "scripts"];
const FOLDERS_IGNORED = new Set(["node_modules", ".git", ".next"]);
const CODE = /\.(ts|tsx|mjs|js)$/;


const ADDRESS_WITH_VERSION = /googleads\.googleapis\.com\/v\d+/;

const LITERAL_OF_VERSION = /(?<=["'`/])v\d{2}(?=["'`/:])/;

function filesOfCode(dir: string): string[] {
  const abs = path.join(ROOT, dir);
  if (!fs.existsSync(abs)) return [];
  const output: string[] = [];
  for (const entry of fs.readdirSync(abs, { withFileTypes: true })) {
    if (FOLDERS_IGNORED.has(entry.name)) continue;
    const rel = path.join(dir, entry.name);
    if (entry.isDirectory()) output.push(...filesOfCode(rel));
    else if (CODE.test(entry.name) && !/\.test\.tsx?$/.test(entry.name)) output.push(rel);
  }
  return output;
}


function withoutComments(source: string): string {
  return source.replace(/\/\*[\s\S]*?\*\//g, "").replace(/(^|[^:])\/\/.*$/gm, "$1");
}

describe("Google Ads API version", () => {
  it(`is within the live window (>= v${FLOOR_OF_WINDOW_LIVE}) — v17 of main failed here`, () => {
    const home = /^v(\d+)$/.exec(VERSAO_DA_API_DO_GOOGLE_ADS);
    expect(home, `formato inesperado: ${VERSAO_DA_API_DO_GOOGLE_ADS}`).not.toBeNull();
    expect(Number(home![1])).toBeGreaterThanOrEqual(FLOOR_OF_WINDOW_LIVE);
  });

  it("lives in one place: no other production file writes the version", () => {
    const infratores: string[] = [];
    for (const file of WHERE_SEARCH.flatMap(filesOfCode)) {
      if (file === MODULE_UNIQUE) continue;
      const source = withoutComments(fs.readFileSync(path.join(ROOT, file), "utf8"));
      const inFolder = file.startsWith(FOLDER_DO_GOOGLE_ADS + path.sep);
      if (ADDRESS_WITH_VERSION.test(source) || (inFolder && LITERAL_OF_VERSION.test(source))) {
        infratores.push(file);
      }
    }
    expect(infratores).toEqual([]);
  });

  it("transport assembles the address WITH the constant (not with a literal)", () => {
    const source = fs.readFileSync(path.join(ROOT, FOLDER_DO_GOOGLE_ADS, "conversions.ts"), "utf8");
    expect(source).toMatch(/\$\{ENDERECO_BASE\}\/\$\{VERSAO_DA_API_DO_GOOGLE_ADS\}\/customers\//);
  });
});

describe("error without JSON becomes readable reason", () => {
  const HTML_DO_404 =
    "<!DOCTYPE html><html lang=en><meta charset=utf-8><title>Error 404 (Not Found)!!1</title>" +
    "<p><b>404.</b> <ins>That’s an error.</ins><p>The requested URL was not found on this server.";

  it("404 in HTML: no markup in the detail, and the version clue appears", () => {
    const body = INTERNOS.lerCorpoDeErro(404, HTML_DO_404);
    const r = INTERNOS.classificaErro(404, body);
    expect(r.tipo).toBe("permanente");
    if (r.tipo !== "permanente") throw new Error("inalcançável");
    expect(r.detalhe).not.toMatch(/[<>]/);
    expect(r.detalhe).toContain(VERSAO_DA_API_DO_GOOGLE_ADS);
    expect(r.detalhe).toMatch(/deactivated/);
  });

  it("another status without JSON: says the status, without the version clue", () => {
    const body = INTERNOS.lerCorpoDeErro(400, "Bad Request");
    expect(body.message).toContain("HTTP 400");
    expect(body.message).not.toMatch(/disabled/);
  });

  it("error in JSON continues to be read as Google says", () => {
    const body = INTERNOS.lerCorpoDeErro(
      400,
      JSON.stringify({ error: { code: 400, status: "INVALID_ARGUMENT", message: "gclid inválido" } }),
    );
    expect(body).toEqual({ code: 400, status: "INVALID_ARGUMENT", message: "gclid inválido" });
  });
});
