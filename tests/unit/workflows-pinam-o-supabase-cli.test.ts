import * as fs from "node:fs";
import * as path from "node:path";

import { describe, expect, it } from "vitest";

const ROOT = path.resolve(__dirname, "../..");
const DIR_WORKFLOWS = path.join(ROOT, ".github/workflows");


const VERSION_EXACT = /^v?\d+\.\d+\.\d+$/;


const ACTION_DO_CLI = /^uses:\s*supabase\/setup-cli@/;

const COMMANDS_INSTALADORES =
  /^\s*(?:-\s+)?(?:sudo\s+)?(?:env\s+)?(?:[A-Za-z_][A-Za-z0-9_]*=\S+\s+)*(?<cmd>npx|npm|pnpm|yarn|bun|bunx|brew|corepack)\b(?<resto>.*)$/;


const AUTO_UPGRADE = /^\s*(?:-\s+)?supabase\s+upgrade\b/;

interface Installation {
  arquivo: string;
  linha: number;
  forma: "ação" | "shell";
  comando: string;

  versao: string | null;
}

function isComment(row: string): boolean {
  return /^\s*#/.test(row);
}

function indent(row: string): number {
  return row.length - row.trimStart().length;
}

function blockDoStep(rows: string[], i: number): string[] {
  const first = rows[i];
  if (first === undefined) return [];
  const base = indent(first);
  const block = [first];
  for (let j = i + 1; j < rows.length; j++) {
    const current = rows[j];
    if (current === undefined) continue;
    if (current.trim() === "") continue;
    if (indent(current) > base) {
      block.push(current);
      continue;
    }
    break;
  }
  return block;
}

function versionDoBlock(block: string[]): string | null {
  for (const row of block) {
    const m = /^\s*version:\s*(?<valor>.+?)\s*$/.exec(row);
    const value = m?.groups?.valor;
    if (value === undefined) continue;
    return value.replace(/\s+#.*$/, "").replace(/^["']|["']$/g, "");
  }
  return null;
}

function bodyOfRow(row: string): string {
  return row
    .trim()
    .replace(/^-\s+/, "")
    .replace(/^run:\s*/, "");
}


function facilities(file: string, rows: string[]): Installation[] {
  const achados: Installation[] = [];

  rows.forEach((row, idx) => {
    if (isComment(row)) return;
    const number = idx + 1;
    const body = bodyOfRow(row);

    if (ACTION_DO_CLI.test(body)) {
      achados.push({
        arquivo: file,
        linha: number,
        forma: "ação",
        comando: row.trim(),
        versao: versionDoBlock(blockDoStep(rows, idx)),
      });
      return;
    }

    if (AUTO_UPGRADE.test(body)) {
      achados.push({ arquivo: file, linha: number, forma: "shell", comando: row.trim(), versao: null });
      return;
    }

    const m = COMMANDS_INSTALADORES.exec(body);
    const rest = m?.groups?.resto;
    if (rest === undefined) return;
    if (!/\bsupabase\b/.test(rest)) return;

    achados.push({
      arquivo: file,
      linha: number,
      forma: "shell",
      comando: row.trim(),
      versao: /\bsupabase@(?<ref>[^\s'"]+)/.exec(rest)?.groups?.ref ?? null,
    });
  });

  return achados;
}

function readWorkflows(): { arquivo: string; linhas: string[] }[] {
  return fs
    .readdirSync(DIR_WORKFLOWS)
    .filter((f) => /\.ya?ml$/.test(f))
    .sort()
    .map((f) => ({
      arquivo: `.github/workflows/${f}`,
      linhas: fs.readFileSync(path.join(DIR_WORKFLOWS, f), "utf8").split("\n"),
    }));
}

function describeLocal(a: Installation): string {
  return `${a.arquivo}:${a.linha} — ${a.comando} (versão declarada: ${a.versao ?? "nenhuma"})`;
}

function isViolation(a: Installation): boolean {
  return a.versao === null || !VERSION_EXACT.test(a.versao);
}

describe("the Supabase CLI is installed in the exact version in the workflows", () => {
  const workflows = readWorkflows();
  const all = workflows.flatMap((w) => facilities(w.arquivo, w.linhas));

  it("the ratchet measures something (vacuity guard)", () => {


    expect(workflows.length, "workflows lidos em .github/workflows").toBeGreaterThan(0);
    expect(
      all.length,
      "nenhuma instalação do CLI encontrada: se o CI deixou de instalar o CLI, ajuste esta guarda DE PROPÓSITO",
    ).toBeGreaterThan(0);
    expect(
      all.some((a) => a.arquivo === ".github/workflows/e2e.yml"),
      "o e2e é quem sobe o stack local da suíte; ele tem de instalar o CLI em algum lugar",
    ).toBe(true);
  });

  it("no workflow installs CLI without exact version", () => {
    const soltas = all.filter(isViolation);

    expect(
      soltas.map(describeLocal),
      "instalação do CLI sem versão exata: o `latest` do registry no minuto do run escolhe o stack " +
        "sob teste (PostgREST, GoTrue, Storage, Realtime) sem commit nosso (#833). " +
        "Declare a versão exata no workflow — subir o pino é ato deliberado, com data e razão no comentário",
    ).toEqual([]);
  });

  it("no workflow lets the CLI auto-update in the middle of the run", () => {
    const upgrades = all.filter((a) => AUTO_UPGRADE.test(a.comando));
    expect(
      upgrades.map(describeLocal),
      "`supabase upgrade` troca a versão depois do run ter começado — o pino deixa de valer",
    ).toEqual([]);
  });

  it("all workflows speak from the same CLI version", () => {
    const versions = [...new Set(all.map((a) => a.versao).filter((v): v is string => v !== null))];

    expect(
      versions.length,
      `versões diferentes do CLI convivem nos workflows: ${versions.join(", ")} — escolha uma e use em todos`,
    ).toBeLessThanOrEqual(1);
  });

  it("the ratchet disapproves what it has to disapprove (counterproof)", () => {
    const morde = [
      "      - uses: supabase/setup-cli@v3",
      "      - uses: supabase/setup-cli@v3\n        with:\n          version: latest",
      "      - uses: supabase/setup-cli@v3\n        with:\n          version: ^2.117.0",
      "      - uses: supabase/setup-cli@v3\n        with:\n          version: 2.117",
      "      - uses: supabase/setup-cli@v3\n        with:\n          version: 2.x",
      "        run: npx supabase start",
      "        run: npm i -g supabase",
      "        run: npm install -g supabase@latest",
      "        run: pnpm dlx supabase@beta db push",
      "        run: brew install supabase/tap/supabase",
      "        run: supabase upgrade",
      "        run: pnpm install && npx supabase start",
    ];

    const escaparam = morde.filter((text) => {
      const achados = facilities("sintetico.yml", text.split("\n"));
      return !achados.some(isViolation);
    });

    expect(
      escaparam,
      "estes casos passariam pela catraca e não deveriam — o regex envelheceu",
    ).toEqual([]);
  });

  it("the ratchet does not disprove what is correct (false positive countertest)", () => {
    const passes = [
      "      - uses: supabase/setup-cli@v3\n        with:\n          version: 2.117.0",
      '      - uses: supabase/setup-cli@v3\n        with:\n          version: "2.117.0" # pino do CI',
      "        run: npx supabase@2.117.0 start",
      "        run: npm i -g supabase@2.117.0",
      "        run: supabase start",
      "        run: supabase status -o env",
      '        run: echo "rode npx supabase start antes"',
      "      # npx supabase sobe o stack na sua máquina",
    ];

    const acusados = passes.flatMap((text) =>
      facilities("sintetico.yml", text.split("\n"))
        .filter(isViolation)
        .map(describeLocal),
    );

    expect(
      acusados,
      "catraca acusando quem está certo — falso positivo ensina o time a ignorá-la",
    ).toEqual([]);
  });
});
