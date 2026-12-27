import { readFileSync } from "node:fs";
import { join } from "node:path";

import { describe, expect, it } from "vitest";

const ROOT = process.cwd();

const PACKAGE_JSON = JSON.parse(
  readFileSync(join(ROOT, "package.json"), "utf8"),
) as { scripts: Record<string, string> };


const with_Env_FILE = Object.entries(PACKAGE_JSON.scripts).filter(([, cmd]) =>
  cmd.includes("--env-file"),
);

const CITED_IN_ISSUE = ["worker", "dev:crons"];

describe("scripts with --env-file survive a checkout without .env", () => {
  it("finds the issue scripts (the guard was not orphaned)", () => {
    for (const name of CITED_IN_ISSUE) {
      expect(PACKAGE_JSON.scripts[name], `script ${name} sumiu do package.json`)
        .toBeTypeOf("string");
    }
    expect(with_Env_FILE.length, "nenhum script usa --env-file — a guarda não mede nada")
      .toBeGreaterThanOrEqual(CITED_IN_ISSUE.length);
  });

  it("no script requires a .env which may not exist", () => {
    const infratores = with_Env_FILE.filter(([, cmd]) => cmd.includes("--env-file="));
    expect(
      infratores,
      `scripts que ainda usam --env-file= (rc 9, "node: .env: not found"):\n` +
        infratores.map(([name, cmd]) => `  ${name}: ${cmd}`).join("\n"),
    ).toEqual([]);
  });

  it("declare --env-file-if-exists for each file, in the right order", () => {
    for (const [name, cmd] of with_Env_FILE) {
      const flags = [...cmd.matchAll(/--env-file(?:-if-exists)?=\S+/g)].map((m) => m[0]);

      expect(flags, `${name}: sem nenhum arquivo de ambiente declarado`).not.toEqual([]);

      for (const flag of flags) {
        expect(flag, `${name}: ${flag} ainda exige o arquivo`).toMatch(
          /^--env-file-if-exists=/,
        );
      }


      const files = flags.map((f) => f.replace(/^--env-file-if-exists=/, ""));
      const iEnv = files.indexOf(".env");
      const iLocal = files.indexOf(".env.local");
      if (iEnv !== -1 && iLocal !== -1) {
        expect(
          iLocal,
          `${name}: .env.local está antes de .env (${files.join(", ")}) — ` +
            `o .env passaria a mandar`,
        ).toBeGreaterThan(iEnv);
      }
    }
  });
});
