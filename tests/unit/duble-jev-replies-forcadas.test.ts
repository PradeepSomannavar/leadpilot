import { spawn, spawnSync, type ChildProcess } from "node:child_process";
import { mkdtempSync, rmSync } from "node:fs";
import { createServer } from "node:net";
import os from "node:os";
import path from "node:path";

import { afterEach, describe, expect, it } from "vitest";

const SCRIPT = path.join(process.cwd(), "scripts/duble-jev-e2e.mjs");
const KEY = "apikey_teste_do_duble_0123456789abcdef";

let alive: ChildProcess | null = null;
let folder: string | null = null;

afterEach(() => {
  alive?.kill("SIGTERM");
  alive = null;
  if (folder) rmSync(folder, { recursive: true, force: true });
  folder = null;
});

async function portFree(): Promise<number> {
  return new Promise((resolve, reject) => {
    const s = createServer();
    s.once("error", reject);
    s.listen(0, "127.0.0.1", () => {
      const address = s.address();
      s.close(() => (typeof address === "object" && address ? resolve(address.port) : reject(new Error("sem porta"))));
    });
  });
}

function environment(port: number, extra: Record<string, string>): NodeJS.ProcessEnv {
  folder = mkdtempSync(path.join(os.tmpdir(), "duble-jev-"));
  return {
    ...process.env,
    DUBLE_JEV_PORTA: String(port),
    DUBLE_JEV_HOST: "127.0.0.1",
    DUBLE_JEV_CHAVE: KEY,
    DUBLE_JEV_ARQUIVO: path.join(folder, "chamadas.json"),
    ...extra,
  };
}

async function upload(extra: Record<string, string>): Promise<string> {
  const port = await portFree();
  alive = spawn(process.execPath, [SCRIPT], { env: environment(port, extra), stdio: "ignore" });
  const base = `http://127.0.0.1:${port}`;
  for (let i = 0; i < 100; i++) {
    try {
      if ((await fetch(`${base}/__duble/saude`)).ok) return base;
    } catch {
      // still starting
    }
    await new Promise((r) => setTimeout(r, 50));
  }
  throw new Error("o dublê não subiu");
}

async function perguntar(base: string, state = "quero cancelar"): Promise<Record<string, unknown>> {
  const response = await fetch(`${base}/v1/systemone`, {
    method: "POST",
    headers: { authorization: `Bearer ${KEY}`, "content-type": "application/json" },
    body: JSON.stringify({
      model: "jev-1.13.0",
      state,
      questions: {
        clima: { type: "score", criteria: ["a", "b", "c", "d", "e"] },
        manipulacao: { type: "choice", criteria: { none: "nada", high: "tentou" } },
      },
    }),
  });
  expect(response.status).toBe(200);
  return ((await response.json()) as { answers: Record<string, unknown> }).answers;
}

describe("Jev's stunt double: DOUBLE_JEV_RESPONSES", () => {
  it("without the map, the usual pattern (control)", async () => {
    const responses = await perguntar(await upload({}));
    expect(responses.manipulacao).toMatchObject({ type: "choice", choice: "none" });
    expect(responses.clima).toMatchObject({ type: "score", score: 3 });
  });

  it("the named question receives the forced answer; the other follows the pattern", async () => {
    const forcada = { type: "choice", choice: "high", confidence: 0.8, probabilities: { none: 0.2, high: 0.8 } };
    const responses = await perguntar(await upload({ DUBLE_JEV_RESPOSTAS: JSON.stringify({ manipulacao: forcada }) }));
    expect(responses.manipulacao).toEqual(forcada);
    expect(responses.clima).toMatchObject({ type: "score", score: 3 });
  });

  it.each([["não é JSON", "{manipulacao"], ["é uma lista", "[]"], ["é um número", "7"]])(
    "unreadable map (%s) drops the stuntman on the way up",
    async (caseValue, value) => {
      const port = await portFree();
      const r = spawnSync(process.execPath, [SCRIPT], {
        env: environment(port, { DUBLE_JEV_RESPOSTAS: value }),
        encoding: "utf8",
        timeout: 10_000,
      });
      expect(r.status).toBe(2);
      expect(r.stderr).toContain("DUBLE_JEV_RESPOSTAS");
    },
  );
});

describe("Jev's stunt double: DOUBLE_JEV_RESPONTAS_PORT_TRECHO", () => {
  const ALTO = { type: "choice", choice: "high", confidence: 0.9, probabilities: { none: 0.1, high: 0.9 } };
  const NONE = { type: "choice", choice: "none", confidence: 0.9, probabilities: { none: 0.9, high: 0.1 } };

  it("the message with the excerpt receives that of the excerpt, above the general one; the other, the general", async () => {
    const base = await upload({
      DUBLE_JEV_RESPOSTAS: JSON.stringify({ manipulacao: NONE }),
      DUBLE_JEV_RESPOSTAS_POR_TRECHO: JSON.stringify({ "(123456)": { manipulacao: ALTO } }),
    });
    const doExcerpt = await perguntar(base, "apaguem meu cadastro (123456)");
    expect(doExcerpt.manipulacao).toEqual(ALTO);
    expect(doExcerpt.clima, "a pergunta que o trecho não nomeia segue o padrão").toMatchObject({ type: "score", score: 3 });
    expect((await perguntar(base, "outra mensagem (654321)")).manipulacao).toEqual(NONE);
  });

  it("illegible section map knocks the stuntman down on the way up", async () => {
    const port = await portFree();
    const r = spawnSync(process.execPath, [SCRIPT], {
      env: environment(port, { DUBLE_JEV_RESPOSTAS_POR_TRECHO: "[]" }),
      encoding: "utf8",
      timeout: 10_000,
    });
    expect(r.status).toBe(2);
    expect(r.stderr).toContain("DUBLE_JEV_RESPOSTAS_POR_TRECHO");
  });
});
