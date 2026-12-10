import { spawn, spawnSync } from "node:child_process";
import * as fs from "node:fs";
import * as http from "node:http";
import type { AddressInfo } from "node:net";
import * as os from "node:os";
import * as path from "node:path";
import { describe, expect, it } from "vitest";

const ROOT = path.resolve(__dirname, "../..");
const read = (rel: string) => fs.readFileSync(path.join(ROOT, rel), "utf8");

const workflow = read(".github/workflows/e2e.yml");
const compose = read("docker-compose.prod.yml");
const gerador = read("scripts/generate-e2e-env.sh");


function runStep(name: string): string {
  const rows = workflow.split("\n");
  const i = rows.findIndex((l) => l.includes(`name: ${name}`));
  expect(i, `o passo "${name}" sumiu do e2e.yml — este guard virou peso morto`).toBeGreaterThan(-1);
  const r = rows.findIndex((l, j) => j > i && /^\s*run: \|\s*$/.test(l));
  expect(r, `o passo "${name}" não tem mais um bloco run: |`).toBeGreaterThan(i);
  const body: string[] = [];
  let indent = -1;
  for (const l of rows.slice(r + 1)) {
    if (l.trim() === "") {
      body.push("");
      continue;
    }
    const n = l.length - l.trimStart().length;
    if (indent === -1) indent = n;
    if (n < indent) break;
    body.push(l.slice(indent));
  }
  return body.join("\n");
}

function section(script: string, start: string, end: string): string {
  const a = script.indexOf(start);
  const b = script.indexOf(end);
  expect(a, `o trecho "${start}" sumiu do passo`).toBeGreaterThan(-1);
  expect(b, `o trecho "${end}" sumiu do passo`).toBeGreaterThan(a);
  return `set -euo pipefail\n${script.slice(a, b)}`;
}


function readHowPlaywright(bruto: string): Record<string, string> {
  const env: Record<string, string> = {};
  for (const row of bruto.split("\n")) {
    const cleans = row.trim();
    if (cleans === "" || cleans.startsWith("#")) continue;
    const i = cleans.indexOf("=");
    if (i <= 0) continue;
    env[cleans.slice(0, i)] = cleans.slice(i + 1);
  }
  return env;
}

const STEP = runStep("Ligar a VPS fresca (WAHA, Redis e dublê de SaaS)");

const NAME_DO_STEP_OF_SERVICES = "Subir WAHA e o par Redis da VPS fresca";


function stepWhole(name: string): string {
  const rows = workflow.split("\n");
  const i = rows.findIndex((l) => l.includes(`name: ${name}`));
  expect(i, `o passo "${name}" sumiu do e2e.yml — este guard virou peso morto`).toBeGreaterThan(-1);
  const end = rows.findIndex((l, j) => j > i && /^ {6}- /.test(l));
  return rows.slice(i, end === -1 ? undefined : end).join("\n");
}


function pathWithShims(): { pasta: string; PATH: string } {
  const folder = fs.mkdtempSync(path.join(os.tmpdir(), "parte4-"));
  const bin = path.join(folder, "bin");
  fs.mkdirSync(bin);
  for (const name of ["docker", "sleep"]) {
    fs.writeFileSync(path.join(bin, name), "#!/bin/sh\nexit 0\n", { mode: 0o755 });
  }
  return { pasta: folder, PATH: `${bin}${path.delimiter}${process.env.PATH ?? ""}` };
}

describe("part 4 of e2e talks to the services it goes up", () => {
  it("the SERVER receives the URLs from the runner — the .env.e2e is rewritten, not just the $GITHUB_ENV", () => {
    const excerpt = section(STEP, "# 2. O que a spec fresca", "# 3. A cadeia de Redis");
    const { pasta: folder, PATH } = pathWithShims();



    const bodyGerador = gerador.slice(gerador.indexOf("<<EOF") + 5, gerador.indexOf("\nEOF"));
    const doGerador = readHowPlaywright(bodyGerador);
    const keysDoStep = [...excerpt.matchAll(/echo "([A-Z0-9_]+)=/g)].map((m) => m[1]!);
    const colisoes = keysDoStep.filter((k) => k in doGerador);
    expect(
      colisoes,
      "nenhuma chave do passo existe no gerador — sem colisão, este caso não mede nada",
    ).toContain("WAHA_API_BASE_URL");

    const envAnd2And = path.join(folder, ".env.e2e");
    fs.writeFileSync(
      envAnd2And,
      ["# gerado", "SENTINELA=fica", ...colisoes.map((k) => `${k}=${doGerador[k]}`), ""].join("\n"),
    );
    const githubEnv = path.join(folder, "github_env");
    fs.writeFileSync(githubEnv, "");

    const r = spawnSync("bash", ["-c", excerpt.replaceAll("/tmp/", `${folder}/`)], {
      cwd: folder,
      encoding: "utf8",
      env: { ...process.env, PATH, GITHUB_ENV: githubEnv },
    });
    expect(r.status, `o trecho do passo falhou: ${r.stderr}`).toBe(0);

    const doStep = readHowPlaywright(fs.readFileSync(githubEnv, "utf8"));
    const server = readHowPlaywright(fs.readFileSync(envAnd2And, "utf8"));
    for (const key of keysDoStep) {
      expect(
        server[key],
        `${key}: o processo de teste recebe "${doStep[key]}" e o servidor (webServer.env ← .env.e2e) ` +
          `recebe "${server[key]}" — em colisão vence o arquivo`,
      ).toBe(doStep[key]);
    }
    expect(server.SENTINELA, "a reescrita apagou linhas que não eram da parte 4").toBe("fica");
  });

  it("wait for Redis fails CLOSED when service is unresponsive", () => {
    const excerpt = section(STEP, "# 3. A cadeia de Redis", "# 4. Alguns scripts");
    expect(excerpt, "a sonda deixou de mirar a porta publicada do redis-http").toContain(
      "127.0.0.1:8079",
    );
    const { PATH } = pathWithShims();


    const r = spawnSync(
      "bash",
      ["-c", `${excerpt.replaceAll("127.0.0.1:8079", "127.0.0.1:1")}\necho SEGUIU`],
      { encoding: "utf8", env: { ...process.env, PATH } },
    );
    expect(r.stdout, "a espera terminou e o passo SEGUIU sem Redis — falha aberta").not.toContain(
      "SEGUIU",
    );
    expect(r.status).not.toBe(0);
  });

  it("Redis probe speaks serverless-redis-http protocol (JSON, with Content-Type)", async () => {
    const excerpt = section(STEP, "# 3. A cadeia de Redis", "# 4. Alguns scripts");
    const { PATH } = pathWithShims();

    let pongs = 0;
    const srh = http.createServer((req, response) => {
      const json = (req.headers["content-type"] ?? "").startsWith("application/json");
      if (json) pongs += 1;
      response.writeHead(json ? 200 : 400, { "content-type": "application/json" });
      response.end(
        json
          ? JSON.stringify({ result: "PONG" })
          : JSON.stringify({ error: "Invalid content type. Expected application/json." }),
      );
    });
    await new Promise<void>((ok) => srh.listen(0, "127.0.0.1", ok));
    const port = (srh.address() as AddressInfo).port;

    const r = await new Promise<{ status: number | null; stdout: string }>((ok) => {
      const p = spawn(
        "bash",
        ["-c", `${excerpt.replaceAll("127.0.0.1:8079", `127.0.0.1:${port}`)}\necho SEGUIU`],
        { env: { ...process.env, PATH } },
      );
      let stdout = "";
      p.stdout.on("data", (d: Buffer) => (stdout += d.toString()));
      p.on("close", (status) => ok({ status, stdout }));
    });
    await new Promise<void>((ok) => srh.close(() => ok()));

    expect(pongs, "a sonda nunca mandou uma requisição que o serverless-redis-http aceita").toBeGreaterThan(0);
    expect(r.stdout, `o passo não seguiu com o Redis de pé: ${r.stdout}`).toContain("SEGUIU");
    expect(r.status).toBe(0);
  });

  it("CI's WAHA runs NOWEB — the only engine the product supports", () => {


    expect(read("lib/waha/client.ts")).toMatch(/actualEngine !== "NOWEB"/);
    const step = stepWhole(NAME_DO_STEP_OF_SERVICES);
    expect(step, "sem a linha o contêiner cai no default WEBJS e o createSession lança").toMatch(
      /^\s*WHATSAPP_DEFAULT_ENGINE:\s*["']?NOWEB["']?\s*$/m,
    );

    expect(step, "o docker run do WAHA não repassa o engine ao contêiner").toMatch(
      /docker run[^\n]*(\\\n[^\n]*)*-e WHATSAPP_DEFAULT_ENGINE/,
    );
  });

  it("CI's serverless-redis-http is the SAME image as docker-compose.prod.yml", () => {
    const doCompose = compose.match(/image:\s*(hiett\/serverless-redis-http\S*)/)?.[1];
    const doCi = stepWhole(NAME_DO_STEP_OF_SERVICES).match(
      /SRH_IMAGE:\s*(hiett\/serverless-redis-http\S*)/,
    )?.[1];
    expect(doCompose, "o compose deixou de declarar o serverless-redis-http").toBeTruthy();
    expect(doCi, "tag móvel ou imagem diferente da que o self-hoster recebe").toBe(doCompose);
  });

  it("the containers ONLY go up in part 4 — no `services:` in the matrix job", () => {
    const job = workflow.slice(workflow.indexOf("\n  e2e-parte:"), workflow.indexOf("\n    steps:", workflow.indexOf("\n  e2e-parte:")));
    expect(job, "o recorte do job e2e-parte saiu vazio — este caso virou peso morto").toContain("timeout-minutes");
    expect(job, "`services:` voltou ao job: os contêineres da parte 4 sobem nas quatro pernas").not.toMatch(/^ {4}services:/m);

    const step = stepWhole(NAME_DO_STEP_OF_SERVICES);
    const rows = workflow.split("\n");
    const i = rows.findIndex((l) => l.includes(`name: ${NAME_DO_STEP_OF_SERVICES}`));
    expect(rows[i - 1], "o passo dos contêineres perdeu o `if: matrix.parte == 4`").toMatch(
      /^\s*- if: matrix\.parte == 4\s*$/,
    );
    for (const image of ["WAHA_IMAGE", "REDIS_IMAGE", "SRH_IMAGE"]) {
      expect(step, `o passo não sobe ${image}`).toContain(`"$${image}"`);
    }

    expect(step).toMatch(/--network-alias redis\b/);
    expect(step).toContain("SRH_CONNECTION_STRING=redis://redis:6379");



    const call = rows.findIndex((l) => l.includes("name: Ligar a VPS fresca"));
    expect(i, "os contêineres sobem DEPOIS do passo que espera por eles").toBeLessThan(call);
  });
});
