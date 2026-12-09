import { execFileSync } from "node:child_process";

import { describe, expect, it } from "vitest";

const ROOT = process.cwd();


const PATH = [".superpowers", "evidence"].join("/");

const IS_FILE_OF_CONTENT = /\.(?:md|mdx|ts|tsx|mts|mjs|cjs|js|json|ya?ml|sh)$/i;

function ignoredByGit(path: string): boolean {
  try {
    execFileSync("git", ["check-ignore", "-q", "--", path], { cwd: ROOT });
    return true;
  } catch (e) {
    const err = e as { status?: number; stderr?: string };
    if (err.status === 1) return false;
    throw new Error(`git check-ignore saiu ${err.status}: ${err.stderr ?? ""}`);
  }
}

function filesWithMention(): string[] {
  let output = "";
  try {
    output = execFileSync(
      "git",
      ["grep", "-lF", "--untracked", "-e", PATH, "--", ".", ":(exclude)evidence", ":(exclude).gitignore"],
      { cwd: ROOT, encoding: "utf8", maxBuffer: 16 * 1024 * 1024 },
    );
  } catch (e) {

    const err = e as { status?: number; stderr?: string };
    if (err.status !== 1) {
      throw new Error(
        `a varredura do caminho de evidência não rodou (git grep saiu ${err.status}): ${err.stderr ?? ""}`,
      );
    }
  }
  return output.split("\n").filter(Boolean).sort();
}

const QUARENTENA = new Set([

  "docs/handoffs/HANDOFF-harness-evolution.md",
  "docs/handoffs/HANDOFF-ia-360.md",
  "docs/handoffs/HANDOFF-operacao-visivel.md",
  "docs/audits/2026-08-14-afirmacoes-de-estado.md",
  "docs/handoffs/HANDOFF-canais-oficial.md",
  "docs/handoffs/HANDOFF-inbox-multimodal.md",
  "docs/superpowers/handoffs/2026-07-17-webhooks.md",
  "docs/testing/HANDOFF-vps-qa.md",
  "docs/superpowers/plans/2026-07-21-onda0-fundacao-midia.md",
  "docs/superpowers/plans/2026-07-21-onda1-midia-na-ui.md",
  "docs/superpowers/plans/2026-07-21-onda2-composer-whatsapp.md",
  "docs/superpowers/plans/2026-07-22-onda3-agente-multimodal.md",
  "docs/superpowers/plans/2026-07-22-onda4-split-mensagens.md",
  "docs/superpowers/plans/2026-07-22-onda5-templates-vendedor.md",
  "docs/superpowers/plans/2026-07-28-atualizar-versao-na-ui.md",
  "docs/superpowers/plans/2026-08-03-gestao-funis.md",
  "docs/superpowers/plans/2026-08-03-navegacao-agrupada.md",
  "docs/research/extensions/04-bancada-executor.md",
  "docs/research/extensions/05-bancada-eventos.md",
  "docs/research/extensions/06-bancada-estado-e-dados.md",
  "docs/research/extensions/07-perfil-comparacao-executor.md",
  "experiments/extensions/README.md",
  "experiments/extensions/common.test.mjs",
  "experiments/extensions/console-process.test.mjs",
  "experiments/extensions/console.spec.mjs",
  "experiments/extensions/playwright.config.mjs",
  "experiments/extensions/runtime/container/quotas.mjs",
  "experiments/extensions/runtime/container/runner.mjs",
  "experiments/extensions/runtime/verify.mjs",
  "experiments/extensions/runtime/workspace.test.mjs",
  "scripts/evidencia-webhooks.ts",
  "tests/e2e/capacidades-do-agente.spec.ts",
  "tests/e2e/moeda-da-organizacao.spec.ts",

  "tests/unit/evidencia-no-caminho-versionado.test.ts",
  "docs/testing/user-journey-map.md",
  "docs/interface-por-vinculo.md",
  "triage/TRIAGEM.md",
]);


function counts(): Map<string, number> {
  const out = new Map<string, number>();
  for (const arq of filesWithMention()) {
    let n = 0;
    try {
      n = Number(
        execFileSync("grep", ["-coF", PATH, arq], { cwd: ROOT, encoding: "utf8" }).trim(),
      );
    } catch {
      n = -1;
    }
    out.set(arq, n);
  }
  return out;
}

describe("the visual evidence goes to the path that git delivers", () => {
  it("the path that this gate prohibits remains ignored — otherwise the rule would become a false alarm", () => {
    expect(
      ignoredByGit(`${PATH}/qualquer-coisa.png`),
      `${PATH} deixou de ser ignorado pelo git — a prova visual passa a ser ` +
        "versionada e este gate inteiro perde o assunto. Apague-o e " +
        "descreva no CLAUDE.md o que o substituiu.",
    ).toBe(true);
  });

  it("the scan sees the path where he is — otherwise silence is worthless", () => {
    expect(filesWithMention()).toContain("tests/unit/evidencia-no-caminho-versionado.test.ts");
  });

  it("no surface of doctrine or writing points to the ignored path", () => {
    const count = counts();
    const infratores = [...count.entries()]
      .filter(([arq]) => !QUARENTENA.has(arq))
      .filter(([arq]) => IS_FILE_OF_CONTENT.test(arq))
      .sort();

    expect(
      infratores.map(([arq, n]) => `  ${arq} (${n}×)`),
      "estes arquivos apontam para um caminho que o .gitignore ignora — quem clonar " +
        `recebe o vazio. Grave em evidence/ (versionado, subpasta por entrega):\n${infratores.map(([arq]) => `  ${arq}`).join("\n")}`,
    ).toEqual([]);
  });

  it("the quarantine does not store files that have left coverage", () => {
    const achieved = new Set(filesWithMention());
    const fantasmas = [...QUARENTENA].filter((d) => !achieved.has(d));
    expect(
      fantasmas,
      "estes estão em QUARENTENA e não são mais alcançados pela varredura — REMOVA-OS:\n" +
        fantasmas.map((f) => `  ${f}`).join("\n"),
    ).toEqual([]);
  });

  it("the quarantine is made of a versioned file, not a loose standard", () => {
    const notVersionados = [...QUARENTENA].filter((d) => {
      try {
        execFileSync("git", ["ls-files", "--error-unmatch", "--", d], { cwd: ROOT, stdio: "pipe" });
        return false;
      } catch {
        return true;
      }
    });
    expect(
      notVersionados,
      "a quarentena aponta para arquivo que o git não versiona:\n" +
        notVersionados.map((f) => `  ${f}`).join("\n"),
    ).toEqual([]);
  });
});
