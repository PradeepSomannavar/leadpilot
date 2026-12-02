import { spawnSync } from "node:child_process";
import { chmodSync, mkdirSync, mkdtempSync, readFileSync, rmSync, statSync, writeFileSync } from "node:fs";
import { tmpdir } from "node:os";
import path from "node:path";

import { afterEach, describe, expect, it } from "vitest";

import { binariosDoSistema } from "../helpers/path-hermetico-do-preparo";

const ROOT = path.resolve(__dirname, "../..");
const WORKFLOW = path.join(ROOT, ".github/workflows/e2e.yml");
const BROWSER = "Instalar o browser";
const FFMPEG = "Instalar o ffmpeg e sondar os encoders";
const AZURE = "http://azure.archive.ubuntu.com/ubuntu/";
const CANONICAL = "http://archive.ubuntu.com/ubuntu/";
const NORMALIZE = "normalizar-fonte";
const DEB_822 = `Types: deb\nURIs: ${AZURE}\nSuites: noble noble-updates\nComponents: main universe\nSigned-By: /usr/share/keyrings/ubuntu-archive-keyring.gpg\nSnapshot: 20261023T120000Z\n`;

function scriptDoStep(name: string): string {
  const rows = readFileSync(WORKFLOW, "utf-8").split("\n");
  const start = rows.findIndex((row) => row.includes(`- name: ${name}`));
  if (start < 0) throw new Error(`Passo ausente: ${name}`);
  const run = rows.findIndex((row, i) => i > start && /^\s+run: \|\s*$/.test(row));
  const body: string[] = [];
  for (const row of rows.slice(run + 1)) {
    if (row.trim() !== "" && !row.startsWith(" ".repeat(10))) break;
    body.push(row.slice(10));
  }
  return body.join("\n");
}

const temporarios: string[] = [];
afterEach(() => {
  for (const dir of temporarios.splice(0)) rmSync(dir, { recursive: true, force: true });
});

function runLocal(step: string, scenario = "azure_parado", source = DEB_822, legacy = false, environment = "github-hosted") {
  const root = mkdtempSync(path.join(tmpdir(), "e2e-apt-failover-"));
  temporarios.push(root);
  const bin = path.join(root, "bin");
  const apt = path.join(root, "apt");
  mkdirSync(bin);
  mkdirSync(path.join(apt, "sources.list.d"), { recursive: true });
  mkdirSync(path.join(apt, "preferences.d"));
  const file = path.join(apt, legacy ? "sources.list" : "sources.list.d/ubuntu.sources");
  writeFileSync(file, source);
  writeFileSync(path.join(apt, "apt-mirrors.txt"), `${AZURE}\tpriority:1\nhttps://archive.ubuntu.com/ubuntu/\tpriority:2\n`);
  const pin = path.join(apt, "preferences.d/pino");
  writeFileSync(pin, "Package: *\nPin: release n=noble\nPin-Priority: 500\n");
  const pinBefore = { texto: readFileSync(pin, "utf-8"), mtime: statSync(pin).mtimeMs };
  const mtimeBefore = statSync(file).mtimeMs;
  const log = path.join(root, "chamadas.log");
  writeFileSync(log, "");
  const executable = (name: string, body: string, interpretador = "/bin/sh") => {
    const file = path.join(bin, name);
    writeFileSync(file, `#!${interpretador}\n${body}\n`);
    chmodSync(file, 0o755);
  };
  executable("timeout", 'echo "timeout $*" >> "$TEST_LOG"\nshift 3\nexec "$@"');
  executable("sudo", `echo "sudo $*" >> "$TEST_LOG"
case "$1" in
  apt-get) exec "$@" ;;
  python3) shift; test "$1" = -; shift; test "$1" = /etc/apt; exec python3 - "$TEST_APT" ;;
  pkill|dpkg) exit 0 ;;
  *) echo "sudo não autorizado no teste: $1" >&2; exit 99 ;;
esac`);
  executable("pnpm", `echo "pnpm $*" >> "$TEST_LOG"
sudo apt-get update -q || exit "$?"
sudo apt-get install -y browser-deps || exit "$?"
if [ "$TEST_SCENARIO" = browser_cdn_parado ]; then
  echo 'Downloading Chrome for Testing from https://cdn.playwright.dev/chrome.zip'
  exit 124
fi`);
  executable("apt-get", `import os, pathlib, re, sys
root = pathlib.Path(os.environ["TEST_APT"])
text = pathlib.Path(os.environ["TEST_SOURCE"]).read_text()
m = re.search(r"^URIs:\\s*(\\S+)", text, re.M)
if not m:
    m = re.search(r"^deb(?:-src)?\\s+(?:\\[[^\\]]*\\]\\s+)?(\\S+)", text, re.M)
uri = m.group(1) if m else "desconhecida"
if uri == "mirror+file:/etc/apt/apt-mirrors.txt":
    uri = (root / "apt-mirrors.txt").read_text().split()[0]
with open(os.environ["TEST_LOG"], "a") as log:
    log.write("apt-get " + " ".join(sys.argv[1:]) + " | " + uri + "\\n")
print("Get:1 " + uri + " noble InRelease", flush=True)
scenario = os.environ["TEST_SCENARIO"]
fatal = {"assinatura": "NO_PUBKEY chave-inexistente", "hash": "Hash Sum mismatch", "pacote": "Unable to locate package ausente", "dpkg": "dpkg: error processing package quebrado (--unpack)"}
if scenario in fatal:
    if scenario in ("assinatura", "hash"):
        print("E: Failed to fetch " + uri + "pool/pacote.deb", flush=True)
    print("E: " + fatal[scenario], flush=True)
    sys.exit(100)
if scenario == "todos_parados" or (scenario not in ("saudavel", "browser_cdn_parado") and "azure.archive.ubuntu.com" in uri):
    sys.exit(124)
if scenario == "indice_invalido" and "update" in sys.argv:
    print("E: The repository is not signed.", flush=True)
    sys.exit(100)
if sys.argv[-1] == "ffmpeg":
    output = pathlib.Path(os.environ["TEST_BIN"]) / "ffmpeg"
    output.write_text('#!/bin/sh\\necho " A..... aac AAC"\\necho " A..... libopus Opus"\\n')
    output.chmod(0o755)
`, "/usr/bin/env python3");
  const script = step === NORMALIZE ? "source scripts/ci/apt-e2e-failover.sh; trocar_espelho_apt_e2e" : scriptDoStep(step);
  const sistema = binariosDoSistema(path.join(root, "sistema"));
  const result = spawnSync("bash", ["-e", "-c", script], {
    cwd: ROOT,
    env: {
      ...process.env, PATH: `${bin}:${sistema}`, HOME: root,
      GITHUB_ACTIONS: "true", RUNNER_ENVIRONMENT: environment, TEST_LOG: log, TEST_APT: apt,
      TEST_SOURCE: file, TEST_SCENARIO: scenario, TEST_BIN: bin,
    },
    encoding: "utf-8",
    timeout: 10_000,
  });
  return {
    status: result.status, saida: result.stdout + result.stderr,
    chamadas: readFileSync(log, "utf-8").trim().split("\n"),
    fonte: readFileSync(file, "utf-8"), mtime: statSync(file).mtimeMs, mtimeAntes: mtimeBefore,
    pin: { texto: readFileSync(pin, "utf-8"), mtime: statSync(pin).mtimeMs }, pinAntes: pinBefore,
  };
}

describe("E2E APT abandons non-terminating Azure source", () => {
  for (const step of [BROWSER, FFMPEG]) {
    it(`${step}: Azure stops, official file installs, without renewing budget`, () => {
      const r = runLocal(step);
      expect(r.status, r.saida).toBe(0);
      expect(r.fonte).toBe(DEB_822.replace(AZURE, CANONICAL));
      expect(r.pin).toEqual(r.pinAntes);
      expect(r.chamadas.filter((row) => row.startsWith("timeout"))).toHaveLength(2);
      for (const call of r.chamadas.filter((row) => row.startsWith("timeout"))) {
        expect(call).toMatch(/^timeout -k 20 180 /);
      }
      const index = r.chamadas.findIndex((row) => row.startsWith("apt-get update") && row.includes(CANONICAL));
      const installs = r.chamadas.findIndex((row) => row.startsWith("apt-get install") && row.includes(CANONICAL));
      expect(index).toBeGreaterThan(-1);
      expect(installs).toBeGreaterThan(index);
      expect(r.chamadas[index]).toContain("--error-on=any");
    });
  }

  it("reaches the local list that the official runner uses, without rewriting your trust", () => {
    const source = DEB_822.replace(AZURE, "mirror+file:/etc/apt/apt-mirrors.txt");
    const r = runLocal(FFMPEG, "azure_parado", source);
    expect(r.status, r.saida).toBe(0);
    expect(r.fonte).toBe(DEB_822.replace(AZURE, "https://archive.ubuntu.com/ubuntu/"));
  });

  it("preserves the options, suite and comment of a legacy deb line", () => {
    const source = `deb [arch=amd64 signed-by=/usr/share/keyrings/ubuntu-archive-keyring.gpg] ${AZURE} noble main # manter\n`;
    const r = runLocal(FFMPEG, "azure_parado", source, true);
    expect(r.status, r.saida).toBe(0);
    expect(r.fonte).toBe(source.replace(AZURE, CANONICAL));
  });

  it("official file also stopped remains red after three limited attempts", () => {
    const r = runLocal(FFMPEG, "todos_parados");
    expect(r.status, r.saida).not.toBe(0);
    expect(r.chamadas.filter((row) => row.startsWith("timeout"))).toHaveLength(3);
  });

  for (const error of ["assinatura", "hash", "pacote", "dpkg"]) {
    it(`${error} fatal: one attempt, source and pin intact`, () => {
      const r = runLocal(FFMPEG, error);
      expect(r.status, r.saida).not.toBe(0);
      expect(r.chamadas.filter((row) => row.startsWith("timeout"))).toHaveLength(1);
      expect(r.fonte).toBe(DEB_822);
      expect(r.mtime).toBe(r.mtimeAntes);
      expect(r.pin).toEqual(r.pinAntes);
    });
  }

  it("healthy source ends without changing URI or rewriting the file", () => {
    const r = runLocal(FFMPEG, "saudavel");
    expect(r.status, r.saida).toBe(0);
    expect(r.chamadas.filter((row) => row.startsWith("timeout"))).toHaveLength(1);
    expect(r.fonte).toBe(DEB_822);
    expect(r.mtime).toBe(r.mtimeAntes);
  });

  it("a similar host is not allowed in Azure", () => {
    const source = DEB_822.replace("azure.archive.ubuntu.com", "azure.archive.ubuntu.com.invalido");
    const r = runLocal(FFMPEG, "todos_parados", source);
    expect(r.status, r.saida).not.toBe(0);
    expect(r.fonte).toBe(source);
    expect(r.mtime).toBe(r.mtimeAntes);
  });

  it("CDN timeout after healthy APT does not change mirror or kill apt-get", () => {
    const r = runLocal(BROWSER, "browser_cdn_parado");
    expect(r.status, r.saida).not.toBe(0);
    expect(r.chamadas.filter((row) => row.startsWith("timeout"))).toHaveLength(1);
    expect(r.chamadas.some((row) => row.startsWith("sudo pkill"))).toBe(false);
    expect(r.fonte).toBe(DEB_822);
  });

  it("refuses recovery in own executor before pkill, dpkg or source change", () => {
    const r = runLocal(FFMPEG, "azure_parado", DEB_822, false, "self-hosted");
    expect(r.status, r.saida).not.toBe(0);
    expect(r.chamadas.filter((row) => row.startsWith("timeout"))).toHaveLength(1);
    expect(r.chamadas.some((row) => /^sudo (pkill|dpkg|python3)/.test(row))).toBe(false);
    expect(r.fonte).toBe(DEB_822);
  });

  it("Unsigned index on target prevents installation", () => {
    const r = runLocal(FFMPEG, "indice_invalido");
    expect(r.status, r.saida).not.toBe(0);
    expect(r.chamadas.some((row) => row.startsWith("apt-get install") && row.includes(CANONICAL))).toBe(false);
    expect(r.chamadas.filter((row) => row.startsWith("timeout"))).toHaveLength(2);
  });

  it("Deb822 multiline only changes URI, keeping key, snapshot and security source", () => {
    const source = DEB_822.replace(`URIs: ${AZURE}`, `URIs:\n ${AZURE}\n https://repo.invalido/ubuntu/`) +
      "\nTypes: deb\nURIs: https://security.ubuntu.com/ubuntu/\nSuites: noble-security\nComponents: main\n";
    const r = runLocal(NORMALIZE, "saudavel", source);
    expect(r.status, r.saida).toBe(0);
    expect(r.fonte).toBe(source.replace(AZURE, CANONICAL));
    expect(r.pin).toEqual(r.pinAntes);
  });

  it("Disabled font and already canonical URI are not rewritten", () => {
    for (const source of [`Enabled: no\n${DEB_822}`, DEB_822.replace(AZURE, CANONICAL)]) {
      const r = runLocal(NORMALIZE, "saudavel", source);
      expect(r.status, r.saida).toBe(0);
      expect(r.fonte).toBe(source);
      expect(r.mtime).toBe(r.mtimeAntes);
    }
  });

  it("comment between multiline URIs remains comment, with the original address", () => {
    const source = DEB_822.replace(`URIs: ${AZURE}`, `URIs:\n ${AZURE}\n # exemplo antigo ${AZURE}`);
    const r = runLocal(NORMALIZE, "saudavel", source);
    expect(r.status, r.saida).toBe(0);
    expect(r.fonte).toBe(source.replace(AZURE, CANONICAL));
  });
});
