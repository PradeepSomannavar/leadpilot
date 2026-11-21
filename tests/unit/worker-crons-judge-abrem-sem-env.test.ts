import { readFileSync } from "node:fs";
import { join } from "node:path";

import { describe, expect, it } from "vitest";

const RAIZ = process.cwd();

const PACKAGE_JSON = JSON.parse(
  readFileSync(join(RAIZ, "package.json"), "utf8"),
) as { scripts: Record<string, string> };

/** Todo script que passa `--env-file` ao `tsx`, na ordem em que ele os declara. */
const COM_Env_FILE = Object.entries(PACKAGE_JSON.scripts).filter(([, cmd]) =>
  cmd.includes("--env-file"),
);

const CITADOS_NA_ISSUE = ["worker", "dev:crons"];

describe("scripts com --env-file sobrevivem a um checkout sem .env", () => {
  it("encontra os scripts da issue (a guarda não ficou órfã)", () => {
    for (const nome of CITADOS_NA_ISSUE) {
      expect(PACKAGE_JSON.scripts[nome], `script ${nome} sumiu do package.json`)
        .toBeTypeOf("string");
    }
    expect(COM_Env_FILE.length, "nenhum script usa --env-file — a guarda não mede nada")
      .toBeGreaterThanOrEqual(CITADOS_NA_ISSUE.length);
  });

  it("nenhum script exige um .env que pode não existir", () => {
    const infratores = COM_Env_FILE.filter(([, cmd]) => cmd.includes("--env-file="));
    expect(
      infratores,
      `scripts que ainda usam --env-file= (rc 9, "node: .env: not found"):\n` +
        infratores.map(([nome, cmd]) => `  ${nome}: ${cmd}`).join("\n"),
    ).toEqual([]);
  });

  it("declara --env-file-if-exists para cada arquivo, na ordem certa", () => {
    for (const [nome, cmd] of COM_Env_FILE) {
      const flags = [...cmd.matchAll(/--env-file(?:-if-exists)?=\S+/g)].map((m) => m[0]);

      expect(flags, `${nome}: sem nenhum arquivo de ambiente declarado`).not.toEqual([]);

      for (const flag of flags) {
        expect(flag, `${nome}: ${flag} ainda exige o arquivo`).toMatch(
          /^--env-file-if-exists=/,
        );
      }

      // A ordem é o contrato: o `.env.local` tem de vir depois para sobrescrever.
      const arquivos = flags.map((f) => f.replace(/^--env-file-if-exists=/, ""));
      const iEnv = arquivos.indexOf(".env");
      const iLocal = arquivos.indexOf(".env.local");
      if (iEnv !== -1 && iLocal !== -1) {
        expect(
          iLocal,
          `${nome}: .env.local está antes de .env (${arquivos.join(", ")}) — ` +
            `o .env passaria a mandar`,
        ).toBeGreaterThan(iEnv);
      }
    }
  });
});
