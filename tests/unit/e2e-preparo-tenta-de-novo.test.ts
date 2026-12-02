import { spawnSync } from "node:child_process";
import { chmodSync, mkdirSync, mkdtempSync, readFileSync, rmSync, writeFileSync } from "node:fs";
import { tmpdir } from "node:os";
import path from "node:path";

import { afterEach, describe, expect, it } from "vitest";

import { binariosDoSistema, BINARIOS_DO_SISTEMA } from "../helpers/path-hermetico-do-preparo";

const AND_2_AND = path.resolve(__dirname, "../../.github/workflows/e2e.yml");

function scriptDoStep(name: string): string {
  const rows = readFileSync(AND_2_AND, "utf-8").split("\n");
  const start = rows.findIndex((l) => l.includes(`- name: ${name}`));
  expect(start, `o passo '${name}' sumiu do e2e.yml`).toBeGreaterThan(-1);
  const run = rows.findIndex((l, i) => i > start && /^\s+run: \|\s*$/.test(l));
  const body: string[] = [];
  for (const l of rows.slice(run + 1)) {
    if (l.trim() !== "" && !l.startsWith(" ".repeat(10))) break;
    body.push(l.slice(10));
  }
  return body.join("\n");
}

const dirs: string[] = [];
afterEach(() => {
  for (const d of dirs.splice(0)) rmSync(d, { recursive: true, force: true });
});


function runLocal(step: string, script: number[]) {
  const root = mkdtempSync(path.join(tmpdir(), "e2e-preparo-"));
  dirs.push(root);
  const bin = path.join(root, "bin");
  mkdirSync(bin);
  const log = path.join(root, "chamadas.log");
  writeFileSync(path.join(root, "roteiro"), script.join("\n") + "\n");
  const falseValue = (name: string, body: string) => {
    writeFileSync(path.join(bin, name), `#!/bin/sh\n${body}\n`);
    chmodSync(path.join(bin, name), 0o755);
  };

  falseValue(
    "timeout",
    `echo "timeout $*" >> "${log}"
rc=$(head -1 "${root}/roteiro"); sed -i.bak 1d "${root}/roteiro"
if [ "$rc" != 0 ]; then echo 'Get:1 http://azure.archive.ubuntu.com/ubuntu/ noble InRelease'; fi
if [ "$rc" = 0 ]; then printf '#!/bin/sh\\necho " A..... aac   AAC (Advanced Audio Coding)"\\necho " A..... libopus   libopus Opus"\\n' > "${bin}/ffmpeg"; chmod +x "${bin}/ffmpeg"; fi
exit "$rc"`,
  );
  falseValue("sudo", `echo "sudo $*" >> "${log}"`);
  const sistema = binariosDoSistema(path.join(root, "sistema"));
  const environment = {
    ...process.env,
    PATH: `${bin}:${sistema}`,
    HOME: root,
    GITHUB_ACTIONS: "true",
    RUNNER_ENVIRONMENT: "github-hosted",
  };
  const r = spawnSync("bash", ["-e", "-c", scriptDoStep(step)], {
    env: environment,
    encoding: "utf-8",
  });
  return {
    status: r.status,
    saida: r.stdout + r.stderr,
    chamadas: readFileSync(log, "utf-8").trim().split("\n"),
    home: root,
    path: environment.PATH,
  };
}

const BROWSER = "Instalar o browser";
const FFMPEG = "Instalar o ffmpeg e sondar os encoders";
const ESTOUROU = 124;

describe("e2e.yml — staging doesn't wait for apt mirror forever", () => {
  it("browser: two failed attempts and the third passes → green, with cleaning between them", () => {
    const r = runLocal(BROWSER, [ESTOUROU, ESTOUROU, 0]);
    expect(r.status, r.saida).toBe(0);
    const tentativas = r.chamadas.filter((c) => c.startsWith("timeout"));
    expect(tentativas).toHaveLength(3);
    expect(tentativas[0]).toMatch(/^timeout -k 20 180 bash -c\s+pnpm exec playwright install --with-deps chromium$/);
    expect(r.chamadas.filter((c) => c === "sudo dpkg --configure -a")).toHaveLength(2);
    expect(r.saida).toContain("::warning");
  });

  it("browser: stuck on 3 → red with ::error::, no fourth attempt", () => {
    const r = runLocal(BROWSER, [ESTOUROU, ESTOUROU, ESTOUROU]);
    expect(r.status, r.saida).toBe(1);
    expect(r.chamadas.filter((c) => c.startsWith("timeout"))).toHaveLength(3);
    expect(r.saida).toContain("::error");
  });

  it("ffmpeg: the 1st attempt does not run update; the next wheel, and the encoder probe passes", () => {
    const r = runLocal(FFMPEG, [ESTOUROU, 0]);
    expect(r.status, r.saida).toBe(0);
    const tentativas = r.chamadas.filter((c) => c.startsWith("timeout"));
    expect(tentativas).toHaveLength(2);
    expect(tentativas[0]).not.toContain("apt-get update");

    expect(tentativas[0]).toContain(`apt-get install -y -q --no-install-recommends -o Dir::Cache::Archives=${r.home}/.cache/ffmpeg-apt/ ffmpeg`);
    expect(tentativas[1]).toContain("sudo apt-get update -q --error-on=any && sudo apt-get install");
  });

  it("ffmpeg: stuck at 3 → red with ::error::", () => {
    const r = runLocal(FFMPEG, [ESTOUROU, ESTOUROU, ESTOUROU]);
    expect(r.status, r.saida).toBe(1);
    expect(r.chamadas.filter((c) => c.startsWith("timeout"))).toHaveLength(3);
    expect(r.saida).toContain("::error");
  });

  it("the ffmpeg cache stores the same folder where the step installs", () => {
    const yml = readFileSync(AND_2_AND, "utf-8");
    const paths = [...yml.matchAll(/path: (~\/\.cache\/ffmpeg-apt\/\*\.deb)/g)].map((m) => m[1]);
    expect(paths, "restaurar e guardar").toHaveLength(2);
    expect(scriptDoStep(FFMPEG)).toContain('debs="$HOME/.cache/ffmpeg-apt"');
  });

  it("the fixture is airtight: the machine's ffmpeg doesn't live in its PATH", () => {
    const r = runLocal(FFMPEG, [0]);
    expect(BINARIOS_DO_SISTEMA.filter((n) => ["ffmpeg", "jq", "pnpm"].includes(n))).toEqual([]);
    const probe = spawnSync(
      "bash",
      [
        "-c",
        'for n in ffmpeg jq pnpm; do printf "%s=%s\\n" "$n" "$(command -v "$n" || echo -)"; done; ' +
          'printf "grep=%s\\n" "$(command -v grep)"',
      ],
      { env: { ...process.env, PATH: r.path }, encoding: "utf-8" },
    );
    expect(probe.stdout.trim().split("\n")).toEqual([
      `ffmpeg=${path.join(r.home, "bin", "ffmpeg")}`,
      "jq=-",
      "pnpm=-",
      expect.stringContaining("/sistema/grep"),
    ]);
  });

  it("both steps have their own timeout-minutes belt", () => {
    const yml = readFileSync(AND_2_AND, "utf-8");
    for (const name of [BROWSER, FFMPEG]) {
      const excerpt = yml.slice(yml.indexOf(`- name: ${name}`)).split("run: |")[0];
      expect(excerpt, name).toMatch(/timeout-minutes: \d+/);
    }
  });
});
