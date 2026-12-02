import { execFileSync } from "node:child_process";
import { mkdirSync, mkdtempSync, readFileSync, rmSync, writeFileSync } from "node:fs";
import { tmpdir } from "node:os";
import { join } from "node:path";

import { describe, expect, it } from "vitest";

const ROOT = process.cwd();
const release = readFileSync(join(ROOT, ".github/workflows/release.yml"), "utf8");
const doctrine = readFileSync(join(ROOT, "docs/doctrine/versionamento.md"), "utf8");
const changelog = readFileSync(join(ROOT, "CHANGELOG.md"), "utf8");

const STEP_IMAGES = "- name: As três imagens existem nesta versão?";
const STEP_LP = "- name: A versão aparece na página de changelog da LP?";


function step(name: string): string {
  const i = release.indexOf(name);
  if (i === -1) return "";
  const rest = release.slice(i + name.length);
  const end = rest.search(/\n {6}- (name|uses):/);
  return name + (end === -1 ? rest : rest.slice(0, end));
}

function runStepLp(responses: Record<string, { status: string; html?: string }>) {
  const block = step(STEP_LP);
  const iRun = block.indexOf("run: |");
  expect(iRun, "o passo da LP não tem bloco run").toBeGreaterThan(-1);
  const body: string[] = [];
  for (const l of block.slice(iRun + "run: |".length).split("\n").slice(1)) {
    if (l.trim() !== "" && !l.startsWith("          ")) break;
    body.push(l.slice(10));
  }
  const falsos = [
    "curl() {",
    '  local url="" corpo="-" formato="" falha_http="" status=404 html=""',
    "  while [ $# -gt 0 ]; do",
    '    case "$1" in',
    '      -o) corpo="$2"; shift ;;',
    '      -w) formato="$2"; shift ;;',
    "      --max-time) shift ;;",
    "      -*f*) falha_http=1 ;;",
    "      -*) ;;",
    '      *) url="$1" ;;',
    "    esac",
    "    shift",
    "  done",
    '  local pasta="$CENARIO${url#"$LP"}"',
    '  if [ -f "$pasta/status" ]; then read -r status < "$pasta/status"; fi',
    '  if [ "$status" = 000 ]; then if [ -n "$formato" ]; then printf 000; fi; return 7; fi',
    '  if [ -n "$falha_http" ] && [ "$status" -ge 400 ]; then return 22; fi',
    '  if [ -f "$pasta/html" ]; then IFS= read -r html < "$pasta/html"; fi',
    '  if [ "$corpo" = "-" ]; then printf "%s\\n" "$html"; else printf "%s\\n" "$html" > "$corpo"; fi',
    '  if [ -n "$formato" ]; then printf "%s" "$status"; fi',
    "}",
    "sleep() { :; }",
  ].join("\n");

  const scenario = mkdtempSync(join(tmpdir(), "passo-lp-"));
  try {

    for (const [path, r] of Object.entries(responses)) {
      const folder = join(scenario, path);
      mkdirSync(folder, { recursive: true });
      writeFileSync(join(folder, "status"), `${r.status}\n`);
      if (r.html !== undefined) writeFileSync(join(folder, "html"), `${r.html}\n`);
    }
    const env = { ...process.env, LP, VERSAO: VERSION, CENARIO: scenario };
    try {
      const output = execFileSync("bash", ["-c", `${falsos}\n${body.join("\n")}`], {
        encoding: "utf8",
        env,
        stdio: ["ignore", "pipe", "pipe"],
      });
      return { exit: 0, saida: output };
    } catch (err) {
      const e = err as { status?: number; stdout?: string; stderr?: string };
      return { exit: e.status ?? -1, saida: `${e.stdout ?? ""}${e.stderr ?? ""}` };
    }
  } finally {
    rmSync(scenario, { recursive: true, force: true });
  }
}

const LP = "http://127.0.0.1:9";
const VERSION = "1.2.3";
const list = (p: string, version: string) => `<ul><li><a href="${p}/${version}">v${version}</a></li></ul>`;


function names(output: string, url: string, code: string): boolean {
  return output
    .split("\n")
    .some((l) => l.startsWith("::error::") && new RegExp(`${url.replaceAll(".", "\\.")}(\\s|$)`).test(l) && new RegExp(`\\b${code}\\b`).test(l));
}

describe("the release reaches the LP changelog page", () => {
  it("the step exists in the cut-tag job, after checking the images", () => {
    const iJob = release.indexOf("\n  cortar-tag:");
    const iImages = release.indexOf(STEP_IMAGES);
    const iLp = release.indexOf(STEP_LP);
    expect(iJob, "o job cortar-tag sumiu").toBeGreaterThan(-1);
    expect(iLp, "o passo que confere a LP sumiu do release.yml").toBeGreaterThan(iJob);

    expect(iLp).toBeGreaterThan(iImages);
  });

  it("runs only in a release cut, and only in the official repository", () => {
    const block = step(STEP_LP);
    const condition = /\n\s+if: (.+)/.exec(block)?.[1] ?? "";
    expect(condition).toContain("steps.pendente.outputs.cortar == 'sim'");
    expect(condition).toContain("github.repository == 'melgarafael/DeskcommCRM'");

    expect(condition).not.toContain("always()");
  });

  it("checks the three languages and fails — not only warns", () => {
    const block = step(STEP_LP);
    for (const p of ["/changelog", "/en/changelog", "/es/changelog"]) expect(block).toContain(p);
    expect(block).toContain("https://www.deskcomm.com.br");
    const branches = [...block.matchAll(/\n(\s+)if \[[^\n]*\]; then\n([\s\S]*?)\n\1fi\b/g)].map((m) => m[2] ?? "");
    const branchesOfError = branches.filter((r) => r.includes("::error::"));
    expect(branchesOfError.length, "o passo deixou de ter os três ramos de erro").toBe(3);


    const branchOfShowcase = branchesOfError.find((r) => r.includes("VITRINE"));
    expect(branchOfShowcase, "o ramo da vitrine fora do ar sumiu").toBeTruthy();
    expect(branchOfShowcase ?? "").toMatch(/redispare/i);
    for (const r of branchesOfError) expect(r, "ramo de erro que não reprova o job").toMatch(/\n\s+exit 1(\n|$)/);
    expect(block).not.toContain("continue-on-error");

    expect(block).toContain('href=\\"${p}/${VERSAO}\\"');
    const probe = block.split("\n").filter((l) => l.includes('href=\\"${p}/${VERSAO}\\"'));
    expect(probe, "a sonda do link deixou de ser uma linha só").toHaveLength(1);
    const SONDAS_WITHOUT_PIPELINE = [
      /^if \[\[ "\$html" == \*"href=\\"\$\{p\}\/\$\{VERSAO\}\\""\* \]\]; then$/,
      /^if grep -qF "href=\\"\$\{p\}\/\$\{VERSAO\}\\"" <<< ?"\$html"; then$/,
    ];
    expect(
      SONDAS_WITHOUT_PIPELINE.some((shape) => shape.test(probe[0]?.trim() ?? "")),
      `a sonda virou uma forma que este teste não reconhece como segura:\n  ${probe[0]?.trim()}`,
    ).toBe(true);
    const code = block
      .split("\n")
      .filter((l) => !l.trim().startsWith("#"))
      .join("\n");
    expect(code, "a sonda voltou a passar o HTML por pipeline").not.toMatch(/(^|[^|])\|\s*grep\b/m);
  });

  it("when the LP does not list the version, the error names the status of each missing page", () => {



    const present = runStepLp({
      "/changelog": { status: "200", html: list("/changelog", VERSION) },
      "/en/changelog": { status: "200", html: list("/en/changelog", VERSION) },
      "/es/changelog": { status: "200", html: list("/es/changelog", VERSION) },
      [`/changelog/${VERSION}`]: { status: "200" },
      [`/en/changelog/${VERSION}`]: { status: "200" },
      [`/es/changelog/${VERSION}`]: { status: "200" },
    });
    expect(present.exit, `com a versão listada o passo devia sair 0:\n${present.saida}`).toBe(0);


    const mixed = runStepLp({
      "/changelog": { status: "200", html: list("/changelog", VERSION) },
      "/es/changelog": { status: "200", html: list("/es/changelog", "1.2.2") },
    });
    expect(mixed.exit, mixed.saida).toBe(1);
    expect(names(mixed.saida, `${LP}/en/changelog`, "404"), `o erro não nomeia o 404 de /en/changelog:\n${mixed.saida}`).toBe(true);
    expect(names(mixed.saida, `${LP}/es/changelog`, "200"), `o erro não nomeia o 200 de /es/changelog:\n${mixed.saida}`).toBe(true);

    expect(names(mixed.saida, `${LP}/changelog`, "200"), `o erro nomeia uma página que não faltou:\n${mixed.saida}`).toBe(false);



    const outDoAr = runStepLp({
      "/changelog": { status: "000" },
      "/en/changelog": { status: "000" },
      "/es/changelog": { status: "000" },
    });
    expect(outDoAr.exit, outDoAr.saida).toBe(1);
    for (const p of ["/changelog", "/en/changelog", "/es/changelog"]) {
      expect(names(outDoAr.saida, `${LP}${p}`, "000"), `o erro não nomeia o 000 de ${p}:\n${outDoAr.saida}`).toBe(true);
    }
  });

  it("the versioning doctrine declares the showcase", () => {
    expect(doctrine).toMatch(/^## A vitrine/m);
    expect(doctrine).toContain("deskcomm.com.br/changelog");
    expect(doctrine).toContain("A versão aparece na página de changelog da LP?");
  });

  it("every section of the CHANGELOG follows the header that the LP knows how to read", () => {

    const HEADER_VERSION = /^## \[(\d+\.\d+\.\d+)\]\s*[—–-]\s*(\d{4}-\d{2}-\d{2})\s*$/;
    const headers = changelog.split("\n").filter((l) => l.startsWith("## "));
    const out = headers.filter((l) => !HEADER_VERSION.test(l) && l.trim() !== "## [Não lançado]");
    expect(out, "seção que a página de changelog da LP não reconheceria").toEqual([]);
    expect(headers.filter((l) => HEADER_VERSION.test(l)).length).toBeGreaterThan(0);
  });
});
