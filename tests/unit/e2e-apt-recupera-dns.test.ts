import { spawnSync } from "node:child_process";
import { chmodSync, mkdirSync, mkdtempSync, readFileSync, rmSync, writeFileSync } from "node:fs";
import { tmpdir } from "node:os";
import path from "node:path";

import { afterEach, describe, expect, it } from "vitest";

import { binariosDoSistema } from "../helpers/path-hermetico-do-preparo";

const ROOT = path.resolve(__dirname, "../..");

const WITHOUT_DNS = `Get:1 file:/etc/apt/apt-mirrors.txt Mirrorlist [144 B]
Ign:2 http://azure.archive.ubuntu.com/ubuntu resolute InRelease
Ign:2 https://archive.ubuntu.com/ubuntu resolute InRelease
Err:2 https://security.ubuntu.com/ubuntu resolute InRelease
  Temporary failure resolving 'azure.archive.ubuntu.com'
  Temporary failure resolving 'archive.ubuntu.com'
  Temporary failure resolving 'security.ubuntu.com'
Fetched 299 kB in 3min 20s (1498 B/s)
W: Failed to fetch mirror+file:/etc/apt/apt-mirrors.txt/dists/resolute/InRelease  Temporary failure resolving 'security.ubuntu.com'
W: Some index files failed to download. They have been ignored, or old ones used instead.
`;
const BROWSER = "Downloading Chromium 140.0 from https://cdn.playwright.dev/chromium.zip\n";

const temporarios: string[] = [];
afterEach(() => {
  for (const dir of temporarios.splice(0)) rmSync(dir, { recursive: true, force: true });
});

function recover(log: string, attempt = 1, environment = "github-hosted") {
  const root = mkdtempSync(path.join(tmpdir(), "e2e-apt-dns-"));
  temporarios.push(root);
  const bin = path.join(root, "bin");
  mkdirSync(bin);
  const calls = path.join(root, "chamadas.log");
  writeFileSync(calls, "");
  writeFileSync(path.join(root, "apt.log"), log);
  for (const name of ["sudo", "sleep"]) {
    writeFileSync(path.join(bin, name), `#!/bin/sh\necho "${name} $*" >> "$TEST_LOG"\n`);
    chmodSync(path.join(bin, name), 0o755);
  }
  const r = spawnSync(
    "bash",
    ["-e", "-c", `source scripts/ci/apt-e2e-failover.sh; recuperar_apt_e2e 124 "${root}/apt.log" ${attempt}`],
    {
      cwd: ROOT,
      env: {
        ...process.env, PATH: `${bin}:${binariosDoSistema(path.join(root, "sistema"))}`,
        GITHUB_ACTIONS: "true", RUNNER_ENVIRONMENT: environment, TEST_LOG: calls,
      },
      encoding: "utf-8",
      timeout: 10_000,
    },
  );
  return {
    status: r.status,
    saida: r.stdout + r.stderr,
    chamadas: readFileSync(calls, "utf-8").split("\n").filter(Boolean),
  };
}

describe("preparing E2E with the runner without DNS", () => {
  it("the measured log repeats: cleans the apt, waits and does not change the mirror", () => {
    const r = recover(WITHOUT_DNS);
    expect(r.status, r.saida).toBe(0);
    expect(r.saida).toContain("resolução de nome (DNS)");
    expect(r.chamadas).toEqual(["sudo pkill -KILL -x apt-get", "sudo dpkg --configure -a", "sleep 20"]);
  });

  it("also repeats when the browser tried to download, waiting longer on the 2nd", () => {
    const r = recover(WITHOUT_DNS + BROWSER, 2);
    expect(r.status, r.saida).toBe(0);
    expect(r.chamadas).toEqual(["sudo pkill -KILL -x apt-get", "sudo dpkg --configure -a", "sleep 40"]);
  });

  it("on the 3rd attempt it returns 0 without new work: the final error is from the loop", () => {
    const r = recover(WITHOUT_DNS, 3);
    expect(r.status, r.saida).toBe(0);
    expect(r.chamadas).toEqual([]);
  });

  it("outside runner disposable refuses before pkill, dpkg or wait", () => {
    const r = recover(WITHOUT_DNS + BROWSER, 1, "self-hosted");
    expect(r.status, r.saida).not.toBe(0);
    expect(r.saida).toContain("Recuperação APT recusada");
    expect(r.chamadas).toEqual([]);
  });

  it("refused hash remains fatal even with DNS failure in the same log", () => {
    const r = recover(`${WITHOUT_DNS}E: Hash Sum mismatch\n`);
    expect(r.status, r.saida).not.toBe(0);
    expect(r.saida).toContain("Falha fatal no preparo APT");
    expect(r.chamadas).toEqual([]);
  });

  it("download failure without DNS error continues outside of APT transport", () => {
    const r = recover(`Get:1 http://azure.archive.ubuntu.com/ubuntu resolute InRelease\n${BROWSER}Error: Failed to download Chromium\n`);
    expect(r.status, r.saida).not.toBe(0);
    expect(r.saida).toContain("Preparo falhou fora do transporte APT");
    expect(r.chamadas).toEqual([]);
  });
});
