// @vitest-environment node
import { spawnSync } from "node:child_process";
import { mkdtempSync, mkdirSync, readFileSync, rmSync, writeFileSync } from "node:fs";
import { tmpdir } from "node:os";
import path from "node:path";

import { afterEach, describe, expect, it } from "vitest";

const KIT = path.join(process.cwd(), "hostgator-setup-kit");
const temporarios: string[] = [];

afterEach(() => {
  while (temporarios.length) rmSync(temporarios.pop()!, { recursive: true, force: true });
});

function folder(): string {
  const dir = mkdtempSync(path.join(tmpdir(), "idioma-cli-"));
  temporarios.push(dir);
  return dir;
}


function bash(script: string, opts: { cwd?: string; env?: Record<string, string> } = {}) {
  const env: NodeJS.ProcessEnv = { NODE_ENV: "test", PATH: process.env.PATH ?? "", HOME: process.env.HOME ?? "", KIT, ...opts.env };
  const r = spawnSync("bash", ["-c", `set -euo pipefail\nsource "$KIT/_i18n.sh"\n${script}`], {
    cwd: opts.cwd ?? process.cwd(),
    env,
    encoding: "utf8",
    input: "",
  });
  return { saida: r.stdout, erro: r.stderr, codigo: r.status };
}

describe("t(): translation, cascade and empty key", () => {
  it("loads shared functions used by the installer and updater", () => {
    const r = bash(`source "$KIT/_common.sh"; declare -F app_esta_no_ar nome_do_projeto_atual vigia_armar`);
    expect(r.codigo, r.erro).toBe(0);
    expect(r.saida.trim().split(/\s+/)).toEqual(["app_esta_no_ar", "nome_do_projeto_atual", "vigia_armar"]);
  });

  it("defaults to English and falls back to the key if a translation is missing", () => {
    expect(bash(`t "Gerando segredos"`).saida).toBe("Generating secrets");
    expect(bash(`t "frase que nenhuma tabela conhece"`).saida).toBe("frase que nenhuma tabela conhece");
  });

  it("an argument with {2} in it is not swapped back with the second argument", () => {
    expect(bash(`t "a {1} b {2}" 'x{2}y' 'Z'`).saida).toBe("a x{2}y b Z");
    expect(bash(`t "Criando o primeiro admin ({1})" 'a{1}b'`).saida).toBe("Creating the first admin (a{1}b)");
  });

  it("returns an empty string without aborting in English", () => {
    const r = bash(`t ""; printf 'fim'`);
    expect(r.codigo).toBe(0);
    expect(r.saida).toBe("fim");
  });
});

describe("ask_language_cli: the decision order without terminal", () => {
  const without = { NONINTERACTIVE: "1" };
  it("sets and exports English without prompting, even with a legacy locale", () => {
    const dir = folder();
    mkdirSync(path.join(dir, "meu-crm"));
    writeFileSync(path.join(dir, "meu-crm", ".env"), "DESKCOMM_IDIOMA_CLI=es\n");
    const r = bash(`perguntar_idioma_cli; printf '%s|%s' "$IDIOMA_CLI" "$DESKCOMM_IDIOMA_CLI"`, {
      cwd: dir,
      env: { ...without, REPO_DIR: "meu-crm", DESKCOMM_IDIOMA_CLI: "pt-BR", IDIOMA_CLI: "es" },
    });
    expect(r.codigo).toBe(0);
    expect(r.saida).toBe("en|en");
  });

  it("accepts the value in quotes and ignores invalid value", () => {
    const quotes = folder();
    writeFileSync(path.join(quotes, ".env"), 'DESKCOMM_IDIOMA_CLI="en"\n');
    expect(bash(`_i18n_idioma_do_env .env`, { cwd: quotes }).saida).toBe("en");
    const invalido = folder();
    writeFileSync(path.join(invalido, ".env"), "DESKCOMM_IDIOMA_CLI=$(exit 42)\n");
    expect(bash(`_i18n_idioma_do_env .env`, { cwd: invalido }).codigo).toBe(1);
  });

  it("with the repeated key is worth the LAST (like load_env), and a .env with CRLF is read", () => {
    const repeated = folder();
    writeFileSync(path.join(repeated, ".env"), "DESKCOMM_IDIOMA_CLI=pt-BR\nDESKCOMM_IDIOMA_CLI=en\n");
    expect(bash(`_i18n_idioma_do_env .env`, { cwd: repeated }).saida).toBe("en");
    const crlf = folder();
    writeFileSync(path.join(crlf, ".env"), "OUTRA_CHAVE=1\r\nDESKCOMM_IDIOMA_CLI=en\r\n");
    expect(bash(`_i18n_idioma_do_env .env`, { cwd: crlf }).saida).toBe("en");
  });
});

describe("reloading _i18n.sh (what update.sh does after load_env) doesn't change the language", () => {
  it("keeps English when a maintenance script loads an old Spanish setting", () => {
    const r = bash(`export DESKCOMM_IDIOMA_CLI=es\nsource "$KIT/_i18n.sh"\nprintf '%s|%s' "$IDIOMA_CLI" "$(t "Gerando segredos")"`);
    expect(r.saida).toBe("en|Generating secrets");
  });

  it("keeps English after the installer initializes the locale and reloads the table", () => {
    const dir = folder();
    writeFileSync(path.join(dir, ".env"), "DESKCOMM_IDIOMA_CLI=es\n");
    const r = bash(`perguntar_idioma_cli\nsource "$KIT/_i18n.sh"\nprintf '%s|%s' "$IDIOMA_CLI" "$(t "Gerando segredos")"`, {
      cwd: dir,
      env: { NONINTERACTIVE: "1" },
    });
    expect(r.saida).toBe("en|Generating secrets");
  });
});

describe("old bash (< 4.4): no table, no spanish, no error", () => {

  const old = { I18N_BASH_MINIMO: "999" };

  it("falls back to the key without writing to stderr if old Bash cannot load the table", () => {
    const r = bash(`printf '%s|%s' "$_I18N_TABELA" "$(t "Gerando segredos")"`, { env: old });
    expect(r.saida).toBe("0|Gerando segredos");
    expect(r.erro).toBe("");
  });

  it("the {N} continue to be exchanged", () => {
    expect(bash(`t "a {1} b {2}" 'x&y' 'Z'`, { env: old }).saida).toBe("a x&y b Z");
  });

  it("t() assignments do not take external quotes (in bash 4.2 they left literal quotes: (\"1\"))", () => {
    const src = readFileSync(path.join(KIT, "_i18n.sh"), "utf8");
    expect(src).not.toMatch(/texto="\$\{texto\/\//);
    expect(src).toMatch(/texto=\$\{texto\/\//);
  });
});

describe("every literal installer t() key has an English translation", () => {
  const SPLICE = "'\"'\"'";

  function keysOfTable(): Set<string> {
    const r = spawnSync("bash", ["-c", `source "$KIT/_i18n.sh"; for k in "\${!_EN[@]}"; do printf '%s\\0' "$k"; done`], {
      env: { NODE_ENV: "test", PATH: process.env.PATH ?? "", KIT },
      encoding: "utf8",
    });
    return new Set(r.stdout.split("\0").filter((k) => k !== ""));
  }


  function keysUsed(file: string): { linha: number; chave: string }[] {
    const original = readFileSync(path.join(KIT, file), "utf8");
    const src = original;
    const achadas: { linha: number; chave: string }[] = [];
    const notComment = (idx: number) => !/^\s*#/.test(src.slice(src.lastIndexOf("\n", idx) + 1, idx));
    const row = (idx: number) => src.slice(0, idx).split("\n").length;
    for (const m of src.matchAll(/(?<![\w$])t\s+"((?:[^"\\]|\\[\s\S])*)"/g)) {
      const bruto = m[1]!;
      if (!notComment(m.index!) || /(?<!\\)\$[\w{(]/.test(bruto) || /(?<!\\)`/.test(bruto)) continue;
      achadas.push({ linha: row(m.index!), chave: bruto.replace(/\\(["\\$`])/g, "$1") });
    }

    for (const m of src.matchAll(/(?<![\w$])t\s+'((?:[^']|'"'"')*)'/g)) {
      if (!notComment(m.index!)) continue;
      achadas.push({ linha: row(m.index!), chave: m[1]!.split(SPLICE).join("'") });
    }
    return achadas;
  }

  it("read the table and the real calls (it's not empty)", () => {
    expect(keysOfTable().size).toBeGreaterThan(300);
    expect(keysUsed("install.sh").length).toBeGreaterThan(250);
  });

  it("no t \"…\" brings the splice '\"'\"' (within double quotes it breaks the word and becomes a pipe)", () => {
    for (const file of ["install.sh", "_common.sh"]) {
      const src = readFileSync(path.join(KIT, file), "utf8");
      const ruins = src.split("\n").map((l, i) => ({ l, n: i + 1 })).filter(({ l }) => /\bt\s+"[^"\n]*'"'"'/.test(l));
      expect(ruins.map(({ n }) => `${file}:${n}`)).toEqual([]);
    }
  });

  it("the phase titles and the word Phase go through t(), instead of coming out in fixed Portuguese", () => {
    const src = readFileSync(path.join(KIT, "install.sh"), "utf8");
    const calls = [...src.matchAll(/^\s*fase\s+\d+\s+(.+)$/gm)].map((m) => m[1]!.trim());
    expect(calls.length, "install.sh deixou de chamar fase N \"título\"").toBeGreaterThanOrEqual(4);
    expect(calls.filter((c) => !c.startsWith('"$(t "'))).toEqual([]);
    expect(src).toMatch(/^fase\(\) \{.*\$\(t "Fase"\)/m);
  });

  for (const file of ["install.sh", "_common.sh"]) {
    it(`${file}: no literal key is left untranslated`, () => {
      const table = keysOfTable();
      const without = keysUsed(file)
        .filter((c) => !table.has(c.chave))
        .map((c) => `${file}:${c.linha} ${JSON.stringify(c.chave.slice(0, 90))}`);
      expect(without, `${without.length} key(s) missing from _EN (hostgator-setup-kit/_i18n.sh)`).toEqual([]);
    });
  }
});
