import { execFileSync } from "node:child_process";
import { existsSync, readFileSync } from "node:fs";
import { join } from "node:path";

import { describe, expect, it } from "vitest";

import {
  MIRROR,
  SOURCE,
  discrepancies,
  listSkills,
  orphanedMirrorSkills,
} from "../../scripts/bundled-skills/espelho";

const ROOT = process.cwd();
const SKILLS = listSkills(ROOT);


const NAME_VALIDO = /^[a-z0-9]+(?:-[a-z0-9]+)*$/;
const NAME_MAX = 64;
const DESCRIPTION_MAX = 1024;
const BODY_MAX_ROWS = 500;
const BUDGET_DESCRIPTIONS = 6000;

function readSkill(nameLocal: string) {
  const text = readFileSync(join(ROOT, SOURCE, nameLocal, "SKILL.md"), "utf8");
  const rows = text.split("\n");
  expect(rows[0], `${nameLocal}: SKILL.md não abre com '---'`).toBe("---");
  const end = rows.indexOf("---", 1);
  expect(end, `${nameLocal}: frontmatter sem '---' de fechamento`).toBeGreaterThan(0);
  const header = rows.slice(1, end);
  const field = (key: string) => desaspar(
    header.find((l) => l.startsWith(`${key}:`))?.slice(key.length + 1).trim() ?? "",
  );
  return { name: field("name"), description: field("description"), cabecalho: header, corpo: rows.slice(end + 1) };
}


function desaspar(value: string): string {
  if (value.length >= 2 && value.startsWith("'") && value.endsWith("'")) return value.slice(1, -1).replaceAll("''", "'");
  if (value.length >= 2 && value.startsWith('"') && value.endsWith('"')) return value.slice(1, -1);
  return value;
}

function problemOfYaml(row: string): string | null {
  const m = /^(\s*)([A-Za-z0-9_-]+):(?: (.*))?$/.exec(row);
  if (!m) return row.trim() === "" ? null : `linha que não é "chave: valor": ${row}`;
  const value = (m[3] ?? "").trim();
  if (value === "") return null;
  if (value.startsWith("'")) {
    const miolo = value.slice(1, -1);
    return value.endsWith("'") && !/(^|[^'])'([^']|$)/.test(miolo) ? null : `aspas simples desbalanceadas em ${m[2]}`;
  }
  if (value.startsWith('"')) return value.endsWith('"') ? null : `aspas duplas desbalanceadas em ${m[2]}`;
  if (/^[&*!|>%@`{\[]/.test(value)) return `${m[2]} começa com caractere reservado do YAML — use aspas`;
  if (/: /.test(value) || value.endsWith(":")) return `${m[2]} tem ": " sem aspas — um parser estrito recusa; use aspas simples`;
  if (/ #/.test(value)) return `${m[2]} tem " #" sem aspas — o resto vira comentário; use aspas`;
  return null;
}

function rastreado(path: string): boolean {
  const output = execFileSync("git", ["ls-files", "--", path], { cwd: ROOT, encoding: "utf8" });
  return output.trim().length > 0;
}

describe("built-in skills — header in the standard that the five CLIs accept", () => {
  it("the source is not empty (empty guard)", () => {
    expect(SKILLS.length, "nenhuma skill em .agents/skills").toBeGreaterThanOrEqual(2);
  });

  it.each(SKILLS)("%s: name equal to directory, lowercase and hyphen", (nameLocal) => {
    const { name } = readSkill(nameLocal);
    expect(name).toBe(nameLocal);
    expect(name).toMatch(NAME_VALIDO);
    expect(name.length).toBeLessThanOrEqual(NAME_MAX);
  });

  it.each(SKILLS)("%s: header is YAML that a strict parser accepts", (nameLocal) => {
    const { cabecalho: header } = readSkill(nameLocal);
    const problems = header.map(problemOfYaml).filter((p): p is string => p !== null);
    expect(problems, `${nameLocal}: cabeçalho que um CLI estrito descarta`).toEqual([]);
  });

  it.each(SKILLS)("%s: description on one line, from 1 to 1024 characters", (nameLocal) => {
    const { description } = readSkill(nameLocal);
    expect(description.length, `${nameLocal}: description vazia`).toBeGreaterThan(0);
    expect(description.length).toBeLessThanOrEqual(DESCRIPTION_MAX);
  });

  it.each(SKILLS)("%s: body fits in 500 lines (the rest goes to references/)", (nameLocal) => {
    const { corpo: body } = readSkill(nameLocal);
    expect(body.length).toBeLessThanOrEqual(BODY_MAX_ROWS);
  });

  it("the descriptions, added together, fit into the budget that the Codex gives to the list of skills", () => {
    const total = SKILLS.reduce((sum, n) => sum + readSkill(n).description.length, 0);
    expect(
      total,
      `${total} caracteres de description — acima disso o Codex encurta e depois remove as descrições, e nenhuma skill aciona sozinha`,
    ).toBeLessThanOrEqual(BUDGET_DESCRIPTIONS);
  });

  it.each(SKILLS)("%s: agents/openai.yaml (Codex metadata) present and with implicit invocation", (nameLocal) => {
    const path = join(ROOT, SOURCE, nameLocal, "agents", "openai.yaml");
    expect(existsSync(path), `${nameLocal}: falta agents/openai.yaml`).toBe(true);
    const yaml = readFileSync(path, "utf8");
    expect(yaml).toMatch(/^\s*display_name:/m);
    expect(yaml).toMatch(/^\s*short_description:/m);


    expect(yaml).not.toMatch(/allow_implicit_invocation:\s*false/);
  });

  it.each(SKILLS)("%s: all references/, scripts/ and assets/ mentioned in SKILL.md exist", (nameLocal) => {
    const text = readFileSync(join(ROOT, SOURCE, nameLocal, "SKILL.md"), "utf8");
    const cited = [...text.matchAll(/(?:references|scripts|assets)\/[A-Za-z0-9_./-]+/g)]
      .map((m) => m[0].replace(/[.,;:)]+$/, ""))
      .filter((c) => !c.endsWith("/"));
    const mortos = [...new Set(cited)].filter((c) => !existsSync(join(ROOT, SOURCE, nameLocal, c)));
    expect(mortos, `${nameLocal} cita arquivo que não existe`).toEqual([]);
  });
});

describe("built-in skills — Claude's mirror is true to the source", () => {
  it.each(SKILLS)("%s: .claude/skills is byte-for-byte the same as .agents/skills", (nameLocal) => {
    expect(
      discrepancies(ROOT, nameLocal),
      `espelho desatualizado — rode: pnpm skills:sync`,
    ).toEqual([]);
  });

  it("no skills tracked in .claude/skills were left without a source", () => {
    expect(orphanedMirrorSkills(ROOT), "a fonte é .agents/skills; apague ou crie a fonte").toEqual([]);
  });

  it.each(SKILLS)("%s: both copies are tracked by git (.gitignore didn't hide either)", (nameLocal) => {
    expect(rastreado(`${SOURCE}/${nameLocal}/SKILL.md`), `${SOURCE}/${nameLocal} fora do git`).toBe(true);
    expect(
      rastreado(`${MIRROR}/${nameLocal}/SKILL.md`),
      `${MIRROR}/${nameLocal} fora do git — o .gitignore libera .claude/skills por allowlist; acrescente o padrão`,
    ).toBe(true);
  });
});

describe("skills embutidas — as portas de acionamento conhecem todas as skills", () => {
  const PORTAS = ["AGENTS.md", "CLAUDE.md", ".cursor/rules/deskcomm-guides.mdc", ".agents/rules/deskcomm-guides.md"];
  const guides = SKILLS.filter((n) => n.startsWith("deskcomm-"));

  it.each(PORTAS)("%s cites each deskcomm-* guide", (port) => {
    const text = readFileSync(join(ROOT, port), "utf8");
    const absent = guides.filter((n) => !text.includes(n));
    expect(absent, `${port} não menciona: ${absent.join(", ")}`).toEqual([]);
  });

  it("the Cursor rule and the Antigravity rule have the same body (only the header changes)", () => {
    const body = (p: string) => readFileSync(join(ROOT, p), "utf8").split("\n---\n").slice(1).join("\n---\n").trim();
    expect(body(".cursor/rules/deskcomm-guides.mdc")).toBe(body(".agents/rules/deskcomm-guides.md"));
  });

  it.each([".claude/settings.json", ".codex/hooks.json"])("%s is valid JSON and points to the session hook", (file) => {
    const json = JSON.parse(readFileSync(join(ROOT, file), "utf8")) as { hooks?: { SessionStart?: unknown[] } };
    expect(json.hooks?.SessionStart?.length ?? 0).toBeGreaterThan(0);
    expect(JSON.stringify(json)).toContain("deskcomm-contribute/scripts/hooks/sessao.sh");
  });
});

describe("built-in skills — outside the Docker image", () => {
  it(".dockerignore excludes harness folders", () => {
    const rows = readFileSync(join(ROOT, ".dockerignore"), "utf8")
      .split("\n")
      .map((l) => l.trim());
    for (const folder of [".claude", ".agents", ".codex", ".cursor", ".opencode"]) {
      expect(rows, `${folder} entra no contexto de build`).toContain(folder);
    }
  });
});
