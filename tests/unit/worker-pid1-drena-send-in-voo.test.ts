// @vitest-environment node
import { spawn } from "node:child_process";
import { existsSync, mkdtempSync, readFileSync, rmSync, writeFileSync } from "node:fs";
import os from "node:os";
import path from "node:path";

import { afterEach, describe, expect, it } from "vitest";

const ROOT = path.resolve(__dirname, "../..");
const DOCKERFILE = path.join(ROOT, "Dockerfile.worker");


function cmdDoWorker(): string[] {
  const row = readFileSync(DOCKERFILE, "utf8")
    .split("\n")
    .map((l) => l.trim())
    .find((l) => l.startsWith("CMD "));
  if (!row) throw new Error("Dockerfile.worker sem linha CMD");
  return JSON.parse(row.slice("CMD ".length)) as string[];
}

const PROBE = `
import { writeFileSync } from "node:fs";
const inicio = Date.now();
process.on("SIGTERM", () => {
  process.stdout.write("drenando\\n");
  setTimeout(() => {
    writeFileSync(process.env.PROBE_RECEIPT as string, JSON.stringify({ ms: Date.now() - inicio }));
    process.exit(0);
  }, 6000);
});
process.stdout.write("pronto\\n");
setInterval(() => undefined, 1000);
`;

let folder: string | null = null;

afterEach(() => {
  if (folder) rmSync(folder, { recursive: true, force: true });
  folder = null;
});

interface DryRun {
  code: number | null;
  signal: NodeJS.Signals | null;
  ms: number;
  recibo: boolean;
}


async function sigtermWithSendInVoo(): Promise<DryRun> {
  const cmd = cmdDoWorker();
  const launcher = cmd.slice(0, -1);
  folder = mkdtempSync(path.join(os.tmpdir(), "probe-2823-"));
  const probe = path.join(folder, "envio-em-voo.ts");
  const receipt = path.join(folder, "recibo.json");
  writeFileSync(probe, PROBE);

  const child = spawn(launcher[0]!, [...launcher.slice(1), probe], {
    cwd: ROOT,
    env: { ...process.env, PROBE_RECEIPT: receipt },
    stdio: ["ignore", "pipe", "pipe"],
  });
  child.stderr?.resume();

  await new Promise<void>((resolve, reject) => {
    let buf = "";
    child.stdout?.on("data", (d: Buffer) => {
      buf += d.toString();
      if (buf.includes("pronto")) resolve();
    });
    child.once("error", reject);
    child.once("exit", () => reject(new Error(`o probe morreu antes do handshake: ${buf}`)));
  });

  return new Promise<DryRun>((resolve) => {
    const t0 = Date.now();
    child.once("exit", (code, signal) => {
      resolve({ code, signal, ms: Date.now() - t0, recibo: existsSync(receipt) });
    });
    child.kill("SIGTERM");
  });
}

describe("worker PID 1 drains sending in flight (#2823)", () => {
  it("CMD is node --import tsx — no pnpm/execa between supervisor and worker", () => {
    expect(cmdDoWorker()).toEqual(["node", "--import", "tsx", "workers/agent-worker/main.ts"]);
  });

  it(
    "SIGTERM with in-flight sending: PID 1 finishes draining, 0 comes out and the receipt is saved",
    async () => {
      const dryRun = await sigtermWithSendInVoo();
      expect(
        dryRun.code,
        `o PID 1 saiu como ${dryRun.signal ?? dryRun.code} depois de ${dryRun.ms} ms`,
      ).toBe(0);
      expect(
        dryRun.ms,
        "o PID 1 morreu antes da drenagem terminar — o envio em voo perde o dono",
      ).toBeGreaterThanOrEqual(5_500);
      expect(
        dryRun.recibo,
        "no instante em que o PID 1 sai, o recibo já tem de estar no disco",
      ).toBe(true);
    },
    30_000,
  );
});
