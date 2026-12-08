// @vitest-environment node
import { spawn } from "node:child_process";
import { mkdtempSync, readFileSync, rmSync, writeFileSync } from "node:fs";
import os from "node:os";
import path from "node:path";

import { afterEach, describe, expect, it } from "vitest";

import { shutdownWithinDeadline } from "./desligamento-no-prazo";

const ROOT = path.resolve(__dirname, "../..");
const MODULE = path.join(__dirname, "desligamento-no-prazo.ts");
const COMPOSE = path.join(ROOT, "docker-compose.prod.yml");
const EXEMPLO_HOSTGATOR = path.join(ROOT, ".env.hostgator.example");
const INSTALL_KIT = path.join(ROOT, "hostgator-setup-kit/install.sh");
const ENV_DO_WORKER = path.join(ROOT, "lib/agent-engine/env.ts");
const MAIN = path.join(__dirname, "main.ts");

const logMudo = { info: () => undefined, warn: () => undefined, error: () => undefined };

let folder: string | null = null;
afterEach(() => {
  if (folder) rmSync(folder, { recursive: true, force: true });
  folder = null;
});

const STAGES = [
  { nome: "laço preso (o `event_log` numa chamada de rede)", pendurar: "lacos" },
  { nome: "workerLoop (claim iniciado que precisa terminar)", pendurar: "workerLoop" },
  { nome: "pool.end()", pendurar: "pool" },
] as const;

describe.each(STAGES)("the deadline covers $name", ({ pendurar: hang }) => {
  it("the deadline expires and the shutdown closes within it — the stage is not left out", async () => {
    const pendurado = new Promise<void>(() => undefined);
    const deadlineMs = 300;
    const t0 = Date.now();
    const end = await shutdownWithinDeadline({
      prazoMs: deadlineMs,
      sinal: "SIGTERM",
      emVoo: () => 2,
      aoSinal: () => undefined,
      encerrar: async () => {
        await Promise.resolve();
        if (hang === "lacos") await pendurado;
        await Promise.resolve();
        if (hang === "workerLoop") await pendurado;
        await Promise.resolve();
        if (hang === "pool") await pendurado;
      },
      log: logMudo as never,
    });
    const decorrido = Date.now() - t0;

    expect(
      end,
      "o desligamento não fechou no prazo: a etapa pendurada ficou FORA da contagem",
    ).toBe("prazo-estourado");
    expect(
      decorrido,
      `saiu em ${decorrido} ms com prazo de ${deadlineMs} ms — o prazo não governou a etapa`,
    ).toBeGreaterThanOrEqual(deadlineMs - 50);
    expect(
      decorrido,
      `levou ${decorrido} ms para um prazo de ${deadlineMs} ms — quem cortou foi outra coisa`,
    ).toBeLessThan(deadlineMs + 1_500);
  }, 15_000);
});

describe("the deadline is the CEILING, not the floor (#2823)", () => {
  it("no hanging stage, leaves as soon as the work is finished — no waiting for the entire deadline", async () => {
    const deadlineMs = 5_000;
    const t0 = Date.now();
    const end = await shutdownWithinDeadline({
      prazoMs: deadlineMs,
      sinal: "SIGTERM",
      emVoo: () => 1,
      aoSinal: () => undefined,
      encerrar: async () => {
        await new Promise((resolve) => setTimeout(resolve, 80));
      },
      log: logMudo as never,
    });
    const decorrido = Date.now() - t0;

    expect(end).toBe("encerrado");
    expect(
      decorrido,
      `levou ${decorrido} ms: o prazo virou piso, e o docker stop paga a espera inteira`,
    ).toBeLessThan(1_000);
  }, 15_000);
});

describe("the clock starts at the signal, not after (#2823)", () => {
  it("the synchronous effect of the signal already runs with the deadline running — `aoSinal` can block without stretching the total", async () => {
    const deadlineMs = 250;
    const t0 = Date.now();
    const end = await shutdownWithinDeadline({
      prazoMs: deadlineMs,
      sinal: "SIGTERM",
      emVoo: () => 0,
      aoSinal: () => {
        const endLock = Date.now() + 400;
        while (Date.now() < endLock) {

        }
      },
      encerrar: async () => {
        await new Promise<void>(() => undefined);
      },
      log: logMudo as never,
    });
    const decorrido = Date.now() - t0;

    expect(end).toBe("prazo-estourado");
    expect(
      decorrido,
      `levou ${decorrido} ms: o relógio armou DEPOIS do efeito do sinal (prazo de ${deadlineMs} ms)`,
    ).toBeLessThan(deadlineMs + 400);
  }, 15_000);
});

interface DryRun {
  code: number | null;
  signal: NodeJS.Signals | null;

  ms: number;
  saida: string;
}

async function dryRunOfSigterm(deadlineMs: number, orderCurrent: boolean): Promise<DryRun> {
  const cmd = readFileSync(path.join(ROOT, "Dockerfile.worker"), "utf8")
    .split("\n")
    .map((l) => l.trim())
    .find((l) => l.startsWith("CMD "));
  if (!cmd) throw new Error("Dockerfile.worker sem linha CMD");
  const launcher = (JSON.parse(cmd.slice("CMD ".length)) as string[]).slice(0, -1);

  folder = mkdtempSync(path.join(os.tmpdir(), "probe-prazo-2823-"));
  const probe = path.join(folder, "probe.ts");
  writeFileSync(
    probe,
    `
import { shutdownWithinDeadline } from ${JSON.stringify(MODULE)};
const prazoMs = Number(process.argv[2]);
const ordemAtual = process.argv[3] === "hoje";
const log = {
  info: () => {},
  warn: () => {},
  // O decorrido sai por aqui: é o número MEDIDO pelo próprio módulo.
  error: (msg, fields) => process.stdout.write("medido " + msg + " " + JSON.stringify(fields) + "\\n"),
};
const lacoPreso = new Promise(() => {});
process.on("SIGTERM", () => {
  ${
    orderCurrent
      ?
        `void (async () => { await lacoPreso; process.exit(0); })();`
      : `void shutdownWithinDeadline({
    prazoMs,
    sinal: "SIGTERM",
    emVoo: () => 1,
    aoSinal: () => {},
    encerrar: async () => { await lacoPreso; },
    log,
  }).then((fim) => process.exit(fim === "prazo-estourado" ? 1 : 0));`
  }
});
process.stdout.write("pronto\\n");
setInterval(() => undefined, 1000);
`,
  );

  const child = spawn(
    launcher[0]!,
    [...launcher.slice(1), probe, String(deadlineMs), orderCurrent ? "hoje" : "atual"],
    { cwd: ROOT, stdio: ["ignore", "pipe", "pipe"] as const },
  );
  let output = "";
  child.stdout.on("data", (d: Buffer) => {
    output += d.toString();
  });
  child.stderr.on("data", (d: Buffer) => {
    output += d.toString();
  });

  await new Promise<void>((resolve, reject) => {
    const see = (): void => {
      if (output.includes("pronto")) resolve();
    };
    child.stdout.on("data", see);
    child.once("error", reject);
    child.once("exit", () => reject(new Error(`o probe morreu antes do handshake: ${output}`)));
  });

  return new Promise<DryRun>((resolve) => {
    const t0 = Date.now();


    const assassino = setTimeout(() => child.kill("SIGKILL"), deadlineMs + 3_000);
    child.once("exit", (code, signal) => {
      clearTimeout(assassino);
      resolve({ code, signal, ms: Date.now() - t0, saida: output });
    });
    child.kill("SIGTERM");
  });
}

describe("test: SIGTERM with attached loop (#2823)", () => {
  it("the repair closes the shutdown on time, with the MEASURED time from SIGTERM to exit", async () => {
    const deadlineMs = 1_500;
    const dryRun = await dryRunOfSigterm(deadlineMs, false);
    const measured = /"decorrido_ms":(\d+)/.exec(dryRun.saida)?.[1];


    console.info(
      `[2823] SIGTERM→exit COM o conserto: ${dryRun.ms} ms ` +
        `(code=${dryRun.code}, decorrido_ms=${measured}, prazo=${deadlineMs})`,
    );

    expect(dryRun.code, `saiu como ${dryRun.signal ?? dryRun.code}`).toBe(1);
    expect(
      dryRun.ms,
      `levou ${dryRun.ms} ms para um prazo de ${deadlineMs} ms — o laço preso ficou FORA da contagem`,
    ).toBeLessThan(deadlineMs + 2_500);
  }, 30_000);

  it("CONTROL: with the deadline starting again after the ties (today), SIGTERM DOES NOT close on time", async () => {
    const deadlineMs = 1_500;
    const dryRun = await dryRunOfSigterm(deadlineMs, true);

    console.info(
      `[2823] SIGTERM→exit SEM o conserto (hoje): ${dryRun.ms} ms ` +
        `(code=${dryRun.code}, signal=${dryRun.signal}) — quem mata é o SIGKILL`,
    );

    expect(
      dryRun.ms,
      `o desligamento de HOJE fechou em ${dryRun.ms} ms — se isso aconteceu, o defeito não está reproduzido`,
    ).toBeGreaterThan(deadlineMs + 2_000);
    expect(dryRun.code, "o processo não pôde escolher o próprio exit: foi morto").toBeNull();
  }, 30_000);
});


function deadlineKit(): { valor: string; segundos: number } {
  const rows = readFileSync(COMPOSE, "utf8").split("\n");
  const start = rows.findIndex((l) => /^ {2}worker:/.test(l));
  if (start < 0) throw new Error("docker-compose.prod.yml sem serviço `worker`");
  for (let i = start + 1; i < rows.length; i++) {
    const row = rows[i]!;
    if (/^ {2}\S/.test(row) && !/^ {4}/.test(row)) break;
    const m = /^ {4}stop_grace_period:\s*(\S+)/.exec(row);
    if (m) {


      const withDefault = /\$\{[A-Z_0-9]+:-([^}]+)\}/.exec(m[1]!)?.[1] ?? m[1]!;
      const seconds = /^(\d+)s$/.exec(withDefault)?.[1];
      if (!seconds) throw new Error(`stop_grace_period ilegível: ${m[1]}`);
      return { valor: m[1]!, segundos: Number(seconds) };
    }
  }
  throw new Error(
    "o serviço `worker` do docker-compose.prod.yml não define `stop_grace_period` — " +
      "sem ele o Docker usa o padrão de 10 s e manda SIGKILL abaixo do prazo do worker",
  );
}

function valueDoEnv(pathLocal: string, key: string): string {
  const m = new RegExp(`^${key}=(.*)$`, "m").exec(readFileSync(pathLocal, "utf8"));
  if (!m) throw new Error(`${key} ausente em ${pathLocal}`);
  return m[1]!.trim();
}

describe("the kit declares `stop_grace_period` consistent with the internal deadline (#2823)", () => {
  it("compose defines the deadline, and it is GREATER than the worker's `SHUTDOWN_GRACE_MS`", () => {
    const kit = deadlineKit();
    const internalDoKit = Number(valueDoEnv(EXEMPLO_HOSTGATOR, "SHUTDOWN_GRACE_MS"));
    const bruto = /SHUTDOWN_GRACE_MS:[^,]*default\(([\d_]+)\)/.exec(readFileSync(ENV_DO_WORKER, "utf8"))?.[1];
    const defaultDoCode = Number(bruto?.replace(/_/g, ""));

    console.info(
      `[2823] stop_grace_period=${kit.valor} (${kit.segundos} s) · ` +
        `SHUTDOWN_GRACE_MS do kit=${internalDoKit} ms · default do worker=${defaultDoCode} ms`,
    );

    expect(
      kit.segundos,
      `o kit dá ${kit.segundos} s ao docker stop e o worker se dá ${internalDoKit} ms — o SIGKILL chega antes do drain`,
    ).toBeGreaterThan(internalDoKit / 1_000);


    expect(
      internalDoKit,
      "o `SHUTDOWN_GRACE_MS` que o kit grava divergiu do default do worker",
    ).toBe(defaultDoCode);
    expect(
      Number(valueDoEnv(EXEMPLO_HOSTGATOR, "WORKER_STOP_GRACE_PERIOD").replace(/s$/, "")),
      "o par do .env do kit não fecha",
    ).toBe(kit.segundos);
  });

  it("install.sh RECORDS the two numbers — the key that it does not write is lost in the next install", () => {
    const install = readFileSync(INSTALL_KIT, "utf8");
    expect(install).toMatch(/envq WORKER_STOP_GRACE_PERIOD /);
    expect(install).toMatch(/envq SHUTDOWN_GRACE_MS /);
  });
});

describe("main.ts turns on the deadline in the signal (#2823)", () => {

  function bodyShutdown(): string {
    const rows = readFileSync(MAIN, "utf8").split("\n");
    const start = rows.findIndex((l) => /const shutdown = async/.test(l));
    if (start < 0) throw new Error("main.ts sem `const shutdown = async`");
    const end = rows.findIndex((l, i) => i > start && /^ {2}\};$/.test(l));
    return rows.slice(start, end + 1).join("\n");
  }

  it("there is no `await` between the signal and the call that sets the deadline", () => {
    const body = bodyShutdown();
    const call = body.indexOf("shutdownWithinDeadline(");
    expect(call, "o shutdown não usa o módulo do prazo").toBeGreaterThan(-1);
    const before = body
      .slice(0, body.lastIndexOf("\n", call))
      .split("\n")
      .filter((l) => !/^\s*(\/\/|\*|\/\*)/.test(l))
      .join("\n");
    expect(
      /\bawait\b/.test(before),
      `o shutdown aguarda algo ANTES de o prazo existir — é exatamente o defeito da issue:\n${before}`,
    ).toBe(false);
  });

  it("the loops, the `workerLoop`, the drain and the `pool.end()` are WITHIN the deadline", () => {
    const body = bodyShutdown();
    const close = body.slice(body.indexOf("encerrar:"));
    for (const stage of ["Promise.all([", "await workerLoop", "[...inFlight]", "pool.end()"]) {
      expect(close, `${stage} fora do que o prazo cobre`).toContain(stage);
    }
  });
});
