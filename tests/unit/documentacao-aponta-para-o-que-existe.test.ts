import { execFileSync } from "node:child_process";
import fs from "node:fs";
import path from "node:path";

import { describe, expect, it } from "vitest";

const ROOT = path.resolve(__dirname, "../..");


const AUTHORITY = [
  "CLAUDE.md",
  "AGENTS.md",
  "CONTRIBUTING.md",
  "ARCHITECTURE.md",
  "README.md",
  "SECURITY.md",
  "docs/index.md",
  "docs/current-state.md",
  "docs/harness-audit.md",
  "docs/threat-model.md",
  "docs/DEPLOY-CHECKLIST.md",
  "docs/SETUP.md",
  "docs/apostila-contribuidor.md",
  "docs/doctrine",
  "docs/runbooks",
  "docs/adr",
  "docs/saas",
  "triagem",


  ".agents/skills",
];

const PONTEIROS_MORTOS_ACCEPTED = new Set([
  "docs/runbooks/ai-credentials-rotation.md::scripts/rotate-ai-cred-aes-key.ts",
]);

const IS_PLACEHOLDER =
  /(^|\/)(?:(?:foo|bar|baz|exemplo|caminho|nome-da-nota)(?=\/|\.|$)|NNNN|\.\.\.|<)/;

const LINK_RELATIVO = /\[[^\]]*\]\((?!https?:|#|mailto:)([^)#\s]+)/g;
const PATH_IN_CRASE =
  /`((?:app|lib|components|workers|scripts|tests|supabase|hooks|docs|hostgator-setup-kit|triagem|\.github|\.agents|\.claude|\.codex|\.cursor|\.opencode)\/[A-Za-z0-9_./[\]-]+\.(?:ts|tsx|sql|sh|yml|yaml|json|md|mdc|toml|mjs))`/g;

function decodificar(target: string): string {
  try {
    return decodeURIComponent(target);
  } catch {
    return target;
  }
}

function markdownsRastreados(): string[] {
  const output = execFileSync("git", ["ls-files", "*.md"], { cwd: ROOT, encoding: "utf8" });
  return output.split("\n").filter(Boolean);
}

function isAuthority(file: string): boolean {
  return AUTHORITY.some((a) => file === a || file.startsWith(`${a}/`));
}

describe("documentation — what it points to exists", () => {
  const docs = markdownsRastreados().filter(isAuthority);

  it("the list of authority documents is not empty", () => {


    expect(docs.length, "nenhum documento de autoridade encontrado").toBeGreaterThan(20);
    expect(docs, "CLAUDE.md saiu do escopo").toContain("CLAUDE.md");
    expect(docs.some((d) => d.startsWith("docs/doctrine/"))).toBe(true);
  });

  it("no relative link points to file that does not exist", () => {
    const mortos: string[] = [];

    for (const doc of docs) {
      const base = path.dirname(path.join(ROOT, doc));
      const text = fs.readFileSync(path.join(ROOT, doc), "utf8");

      for (const [, target] of text.matchAll(LINK_RELATIVO)) {
        if (!target || IS_PLACEHOLDER.test(target)) continue;
        if (fs.existsSync(path.resolve(base, decodificar(target)))) continue;
        if (PONTEIROS_MORTOS_ACCEPTED.has(`${doc}::${target}`)) continue;
        mortos.push(`${doc} → ${target}`);
      }
    }

    expect(mortos, `link(s) para arquivo inexistente:\n${mortos.join("\n")}`).toEqual([]);
  });

  it("no path cited in backticks points to a file that does not exist", () => {
    const mortos: string[] = [];

    for (const doc of docs) {
      const text = fs.readFileSync(path.join(ROOT, doc), "utf8");

      for (const [, target] of text.matchAll(PATH_IN_CRASE)) {
        if (!target || IS_PLACEHOLDER.test(target)) continue;
        if (fs.existsSync(path.join(ROOT, target))) continue;
        if (PONTEIROS_MORTOS_ACCEPTED.has(`${doc}::${target}`)) continue;
        mortos.push(`${doc} → ${target}`);
      }
    }

    expect(mortos, `path(s) citados que não existem:\n${mortos.join("\n")}`).toEqual([]);
  });

  it("no to-do notes on already activated gates survived", () => {
    const PHRASES_MORTAS = [
      "assim que o check entrar na branch protection",
      "imagem quebrada ainda não bloqueia merge",
      "`imagens-ok` ainda não está",
      "imagens-ok` ainda não é obrigatório",
    ];

    const violations: string[] = [];

    const QUOTE = /(já disse|dizia|dizendo|afirmava|carregou|carregava|["“«])[^"“«]{0,60}$/;

    for (const doc of docs) {
      const rows = fs.readFileSync(path.join(ROOT, doc), "utf8").split("\n");

      for (const row of rows) {
        if (row.trimStart().startsWith(">")) continue;
        for (const phrase of PHRASES_MORTAS) {
          const i = row.indexOf(phrase);
          if (i === -1) continue;
          if (QUOTE.test(row.slice(0, i))) continue;
          violations.push(`${doc}: "${phrase}"`);
        }
      }
    }

    expect(
      violations,
      `nota de pendência sobrevivente — o gate citado JÁ está ativo:\n${violations.join("\n")}\n` +
        `confira a régua real: gh api repos/melgarafael/DeskcommCRM/branches/main/protection --jq '.required_status_checks.contexts'`,
    ).toEqual([]);
  });
});
