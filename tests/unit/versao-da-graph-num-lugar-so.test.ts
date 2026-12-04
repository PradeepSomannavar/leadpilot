import fs from "node:fs";
import path from "node:path";

import ts from "typescript";
import { afterEach, describe, expect, it, vi } from "vitest";

import { VERSAO_PADRAO_DA_GRAPH, graphVersion } from "@/lib/graph-version";

const ROOT = path.join(__dirname, "..", "..");


const MODULE_UNIQUE = path.join("lib", "graph-version.ts");


const WHERE_SEARCH = ["app", "lib", "components", "hooks", "workers", "scripts"];

const FOLDERS_IGNORED = new Set([
  "node_modules",
  ".git",
  ".next",
  "test-results",
  "playwright-report",
]);

const CODE = /\.(ts|tsx|mjs|js)$/;

const LITERAL_OF_VERSION = /(?<=["'`/])v\d+\.\d+(?=["'`/?#]|\$\{)/;


const AND_VERSION_OF_GRAPH = [
  "      `https://graph.facebook.com/v22.0/${input.phoneNumberId}` +",
  "const BASE = `https://graph.facebook.com/v22.0`;",
  'const url = "https://graph.facebook.com/v22.0?fields=id";',
  "const url = `/v22.0${caminho}`;",
  'const url = "v22.0/" + id;',
  'const version = input.graphVersion ?? "v22.0";',
  "const v = 'v26.0';",
];


const NOT_AND_VERSION_OF_GRAPH = [
  '<div className="ds-sub">design system · v0.1</div>',
  'const release = "v1.25.0";',
  "const rota = `/api/v1/contacts`;",
  "      `https://graph.facebook.com/${version}/${input.phoneNumberId}` +",
  "const url = `https://graph.facebook.com/${VERSAO_DA_API}/${caminho}`;",
];

function withoutComments(source: string, file = "trecho.tsx"): string {
  const type = file.endsWith(".tsx")
    ? ts.ScriptKind.TSX
    : /\.m?js$/.test(file)
      ? ts.ScriptKind.JS
      : ts.ScriptKind.TS;
  const root = ts.createSourceFile(file, source, ts.ScriptTarget.Latest, true, type);
  const isCode = new Uint8Array(source.length);

  const mark = (inValue: ts.Node): void => {
    if (inValue.kind >= ts.SyntaxKind.FirstJSDocNode && inValue.kind <= ts.SyntaxKind.LastJSDocNode) return;
    const children = inValue.getChildren(root);
    if (children.length === 0) {
      isCode.fill(1, inValue.getStart(root), inValue.getEnd());
      return;
    }
    for (const child of children) mark(child);
  };
  mark(root);

  const output: string[] = new Array(source.length);
  for (let i = 0; i < source.length; i++) {
    const c = source[i]!;
    output[i] = isCode[i] === 1 || c === "\n" || c === "\r" ? c : " ";
  }
  return output.join("");
}


function rowsWithVersion(source: string, file?: string): string[] {
  if (!LITERAL_OF_VERSION.test(source)) return [];
  return withoutComments(source, file)
    .split("\n")
    .filter((row) => LITERAL_OF_VERSION.test(row));
}

function scan(directory: string, achados: string[] = []): string[] {
  for (const entry of fs.readdirSync(directory, { withFileTypes: true })) {
    const pathLocal = path.join(directory, entry.name);
    if (entry.isDirectory()) {
      if (FOLDERS_IGNORED.has(entry.name)) continue;
      scan(pathLocal, achados);
      continue;
    }
    if (!CODE.test(entry.name)) continue;

    if (/\.(test|spec)\./.test(entry.name)) continue;
    achados.push(pathLocal);
  }
  return achados;
}

const FILES = WHERE_SEARCH.flatMap((folder) => scan(path.join(ROOT, folder)));

function culpados(): string[] {
  return FILES.filter((pathLocal) => {
    const relativo = path.relative(ROOT, pathLocal);
    if (relativo === MODULE_UNIQUE) return false;
    return rowsWithVersion(fs.readFileSync(pathLocal, "utf8"), pathLocal).length > 0;
  }).map((pathLocal) => path.relative(ROOT, pathLocal));
}

describe("the Graph version has just one place", () => {
  afterEach(() => vi.unstubAllEnvs());

  it("no production files write the Graph version by hand", () => {
    expect(FILES.length).toBeGreaterThan(1000);
    expect(FILES.map((c) => path.relative(ROOT, c))).toContain(MODULE_UNIQUE);

    expect(culpados()).toEqual([]);
  });

  it("the single module declares the version — the turnstile does not pass with the file deleted", () => {
    const literals = rowsWithVersion(fs.readFileSync(path.join(ROOT, MODULE_UNIQUE), "utf8"), MODULE_UNIQUE).map(
      (row) => row.match(LITERAL_OF_VERSION)![0],
    );

    expect(literals).toEqual([VERSAO_PADRAO_DA_GRAPH]);
  });

  it("the turnstile recognizes the version in the middle of the address, and does not confuse version with something else", () => {


    const pegas = (rows: string[]) => rows.filter((row) => rowsWithVersion(row).length > 0);

    expect(pegas(AND_VERSION_OF_GRAPH)).toEqual(AND_VERSION_OF_GRAPH);
    expect(pegas(NOT_AND_VERSION_OF_GRAPH)).toEqual([]);


    expect(pegas(["// a Meta reescreveu o next para https://graph.facebook.com/v25.0/abc"])).toEqual([]);
    expect(pegas(["const x = 1; // chamado em https://graph.facebook.com/v22.0/abc"])).toEqual([]);
  });

  it("comment is what the parser says it is — `/*` and `//` inside string and template do not hide code", () => {


    const globBeforeDoJsDoc = [
      'const ACEITOS = ["image/*", "audio/*"];',
      "const URL_DA_GRAPH = `https://graph.facebook.com/v22.0/${id}`;",
      "/** Confere o número antes de gravar. */",
      "export async function validar() {}",
    ].join("\n");
    expect(rowsWithVersion(globBeforeDoJsDoc, "validate-credentials.ts")).toEqual([
      "const URL_DA_GRAPH = `https://graph.facebook.com/v22.0/${id}`;",
    ]);


    expect(rowsWithVersion("const url = `${protocolo}//graph.facebook.com/v22.0/${id}`;")).toHaveLength(1);



    const onlyComments = [
      'const ACEITOS = ["image/*"];',
      "// a Meta reescreveu o next para https://graph.facebook.com/v25.0/abc",
      '/** doc citando "v22.0" */',
      'const re = /\\/\\*[\\s\\S]*?\\*\\//g; /* bloco `v23.0` */ // linha "v24.0"',
    ].join("\n");
    expect(rowsWithVersion(onlyComments, "vizinho.ts")).toEqual([]);
  });

  it(".env.example does not advertise a different version than the one the code uses", () => {
    const exemplo = fs.readFileSync(path.join(ROOT, ".env.example"), "utf8");
    const row = exemplo.split("\n").find((l) => /^META_GRAPH_VERSION=/.test(l));

    expect(row).toBeDefined();
    const value = row!.slice("META_GRAPH_VERSION=".length).trim();
    if (value !== "") expect(value).toBe(VERSAO_PADRAO_DA_GRAPH);
  });

  it("graphVersion() honors META_GRAPH_VERSION and defaults without it", () => {
    vi.stubEnv("META_GRAPH_VERSION", "v23.0");
    expect(graphVersion()).toBe("v23.0");

    vi.stubEnv("META_GRAPH_VERSION", "");
    expect(graphVersion()).toBe(VERSAO_PADRAO_DA_GRAPH);
  });
});
