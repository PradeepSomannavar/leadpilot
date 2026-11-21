import { execFileSync } from "node:child_process";

import { describe, expect, it } from "vitest";

const RAIZ = process.cwd();

/** O caminho proibido, escrito uma vez para o teste inteiro citar. */
const CAMINHO = [".superpowers", "evidence"].join("/");

const EH_ARQUIVO_DE_CONTEUDO = /\.(?:md|mdx|ts|tsx|mts|mjs|cjs|js|json|ya?ml|sh)$/i;

function ignoradoPorGit(caminho: string): boolean {
  try {
    execFileSync("git", ["check-ignore", "-q", "--", caminho], { cwd: RAIZ });
    return true;
  } catch (e) {
    const err = e as { status?: number; stderr?: string };
    if (err.status === 1) return false;
    throw new Error(`git check-ignore saiu ${err.status}: ${err.stderr ?? ""}`);
  }
}

function arquivosComAMencao(): string[] {
  let saida = "";
  try {
    saida = execFileSync(
      "git",
      ["grep", "-lF", "--untracked", "-e", CAMINHO, "--", ".", ":(exclude)evidence", ":(exclude).gitignore"],
      { cwd: RAIZ, encoding: "utf8", maxBuffer: 16 * 1024 * 1024 },
    );
  } catch (e) {
    // `git grep` sai 1 quando não casa nada — que aqui é o resultado bom.
    const err = e as { status?: number; stderr?: string };
    if (err.status !== 1) {
      throw new Error(
        `a varredura do caminho de evidência não rodou (git grep saiu ${err.status}): ${err.stderr ?? ""}`,
      );
    }
  }
  return saida.split("\n").filter(Boolean).sort();
}

const QUARENTENA = new Set([
  // ── Registro histórico: reescrever faria o documento MENTIR sobre o dia ────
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
  "docs/research/extensoes/04-bancada-executor.md",
  "docs/research/extensoes/05-bancada-eventos.md",
  "docs/research/extensoes/06-bancada-estado-e-dados.md",
  "docs/research/extensoes/07-perfil-comparacao-executor.md",
  "experiments/extensoes/README.md",
  "experiments/extensoes/common.test.mjs",
  "experiments/extensoes/console-process.test.mjs",
  "experiments/extensoes/console.spec.mjs",
  "experiments/extensoes/playwright.config.mjs",
  "experiments/extensoes/runtime/container/quotas.mjs",
  "experiments/extensoes/runtime/container/runner.mjs",
  "experiments/extensoes/runtime/verify.mjs",
  "experiments/extensoes/runtime/workspace.test.mjs",
  "scripts/evidencia-webhooks.ts",
  "tests/e2e/capacidades-do-agente.spec.ts",
  "tests/e2e/moeda-da-organizacao.spec.ts",
  // ── Este arquivo: o próprio nome do caminho, nas asserções e nas mensagens ──
  "tests/unit/evidencia-no-caminho-versionado.test.ts",
  "docs/testing/user-journey-map.md",
  "docs/interface-por-vinculo.md",
  "triagem/TRIAGEM.md",
]);

/** Ocorrências por arquivo, para a mensagem de falha dizer o tamanho do estrago. */
function contagens(): Map<string, number> {
  const out = new Map<string, number>();
  for (const arq of arquivosComAMencao()) {
    let n = 0;
    try {
      n = Number(
        execFileSync("grep", ["-coF", CAMINHO, arq], { cwd: RAIZ, encoding: "utf8" }).trim(),
      );
    } catch {
      n = -1; // o arquivo sumiu entre a varredura e a contagem: o caso abaixo acusa
    }
    out.set(arq, n);
  }
  return out;
}

describe("a evidência visual vai para o caminho que o git entrega", () => {
  it("o caminho que este gate proíbe continua ignorado — senão a regra virou falso alarme", () => {
    expect(
      ignoradoPorGit(`${CAMINHO}/qualquer-coisa.png`),
      `${CAMINHO} deixou de ser ignorado pelo git — a prova visual passa a ser ` +
        "versionada e este gate inteiro perde o assunto. Apague-o e " +
        "descreva no CLAUDE.md o que o substituiu.",
    ).toBe(true);
  });

  it("a varredura enxerga o caminho onde ele está — senão o silêncio não vale nada", () => {
    expect(arquivosComAMencao()).toContain("tests/unit/evidencia-no-caminho-versionado.test.ts");
  });

  it("nenhuma superfície de doutrina ou de escrita aponta para o caminho ignorado", () => {
    const contagem = contagens();
    const infratores = [...contagem.entries()]
      .filter(([arq]) => !QUARENTENA.has(arq))
      .filter(([arq]) => EH_ARQUIVO_DE_CONTEUDO.test(arq))
      .sort();

    expect(
      infratores.map(([arq, n]) => `  ${arq} (${n}×)`),
      "estes arquivos apontam para um caminho que o .gitignore ignora — quem clonar " +
        `recebe o vazio. Grave em evidence/ (versionado, subpasta por entrega):\n${infratores.map(([arq]) => `  ${arq}`).join("\n")}`,
    ).toEqual([]);
  });

  it("a quarentena não guarda arquivo que saiu da cobertura", () => {
    const alcancados = new Set(arquivosComAMencao());
    const fantasmas = [...QUARENTENA].filter((d) => !alcancados.has(d));
    expect(
      fantasmas,
      "estes estão em QUARENTENA e não são mais alcançados pela varredura — REMOVA-OS:\n" +
        fantasmas.map((f) => `  ${f}`).join("\n"),
    ).toEqual([]);
  });

  it("a quarentena é feita de arquivo versionado, não de padrão solto", () => {
    const naoVersionados = [...QUARENTENA].filter((d) => {
      try {
        execFileSync("git", ["ls-files", "--error-unmatch", "--", d], { cwd: RAIZ, stdio: "pipe" });
        return false;
      } catch {
        return true;
      }
    });
    expect(
      naoVersionados,
      "a quarentena aponta para arquivo que o git não versiona:\n" +
        naoVersionados.map((f) => `  ${f}`).join("\n"),
    ).toEqual([]);
  });
});
