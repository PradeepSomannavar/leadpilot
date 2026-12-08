import { createServer, type Server } from "node:http";
import type { AddressInfo } from "node:net";

import { afterAll, beforeAll, describe, expect, it } from "vitest";

import { DEFAULT_TIMEOUT_MS, MEDIA_TIMEOUT_CAP_MS, WahaClient } from "./client";

let muted: Server;
let urlMuted = "";
let slow: Server;
let urlSlow = "";
const DELAY_OF_SLOW_MS = 400;

beforeAll(async () => {
  muted = createServer(() => {
  });
  slow = createServer((_req, res) => {
    setTimeout(() => {
      res.writeHead(200, { "content-type": "application/json" });
      res.end(JSON.stringify({ id: "ok" }));
    }, DELAY_OF_SLOW_MS);
  });
  await Promise.all([
    new Promise<void>((r) => muted.listen(0, "127.0.0.1", r)),
    new Promise<void>((r) => slow.listen(0, "127.0.0.1", r)),
  ]);
  urlMuted = `http://127.0.0.1:${(muted.address() as AddressInfo).port}`;
  urlSlow = `http://127.0.0.1:${(slow.address() as AddressInfo).port}`;
});

afterAll(async () => {
  await Promise.all([
    new Promise<void>((r) => muted.close(() => r())),
    new Promise<void>((r) => slow.close(() => r())),
  ]);
});

async function measure(fn: () => Promise<unknown>): Promise<{ ms: number; erro: string }> {
  const t0 = performance.now();
  try {
    await fn();
    return { ms: performance.now() - t0, erro: "" };
  } catch (e) {
    return { ms: performance.now() - t0, erro: e instanceof Error ? e.message : String(e) };
  }
}

describe("Timeout constants match the specification", () => {
  it("Default timeout is 15s as specified in docs/specs/03-spec-whatsapp-waha.md:636", () => {
    expect(DEFAULT_TIMEOUT_MS).toBe(15_000);
  });

  it("Media timeout is LONGER because convert=true runs ffmpeg before responding", () => {
    expect(MEDIA_TIMEOUT_CAP_MS).toBeGreaterThan(DEFAULT_TIMEOUT_MS);
  });
});

describe("A socket accepting without responding times out instead of hanging", () => {
  const customer = () => new WahaClient(urlMuted, "chave-de-teste");

  it("⭐ sendMessage gives up within its timeout", async () => {
    const c = new WahaClient(urlMuted, "chave-de-teste", { tetoMs: 250 });
    const { ms, erro: errorLocal } = await measure(() => c.sendMessage("sessao", "5511999@c.us", "oi"));
    expect(errorLocal, "a chamada não falhou — ficou pendurada até o timeout do vitest").not.toBe("");
    expect(ms, `demorou ${Math.round(ms)}ms com teto de 250ms`).toBeLessThan(3_000);
  });

  it("startSession gives up within its timeout", async () => {
    const c = new WahaClient(urlMuted, "chave-de-teste", { tetoMs: 250 });
    const { ms, erro: errorLocal2 } = await measure(() => c.startSession("sessao"));
    expect(errorLocal2).not.toBe("");
    expect(ms).toBeLessThan(3_000);
  });

  it("Error explicitly identifies timeout rather than pretending WAHA rejected", async () => {
    const c = new WahaClient(urlMuted, "chave-de-teste", { tetoMs: 250 });
    const { erro: errorLocal3 } = await measure(() => c.sendMessage("sessao", "5511999@c.us", "oi"));
    expect(errorLocal3.toLowerCase()).toMatch(/timeout|tempo|abort/);
  });

  it("Positive control: the same call passes against a RESPONDING server", async () => {
    const c = new WahaClient(urlSlow, "chave-de-teste", { tetoMs: 5_000 });
    const { erro: errorLocal4 } = await measure(() => c.sendMessage("sessao", "5511999@c.us", "oi"));
    expect(errorLocal4, "o cliente passou a falhar mesmo contra um WAHA saudável").toBe("");
  });

  it("The optionless client uses the default timeout, never unlimited", () => {
    const c = customer() as unknown as { tetoMs: number };
    expect(c.tetoMs).toBe(DEFAULT_TIMEOUT_MS);
  });
});

describe("Complete surface — no fetch omitted", () => {
  it("⭐ No raw fetch remains in lib/waha/client.ts", async () => {
    const { readFileSync } = await import("node:fs");
    const { join } = await import("node:path");
    const source = readFileSync(join(process.cwd(), "lib/waha/client.ts"), "utf8");

    expect(source, "o wrapper com teto não existe neste arquivo").toContain("fetchComTeto");

    const rawItems = source
      .split("\n")
      .map((l, i) => [i + 1, l] as const)
      .filter(
        ([, l]) =>
          /(?<![\w.])fetch\(/.test(l) &&
          !l.includes("fetchComTeto") &&
          !l.includes("AbortSignal.timeout"),
      );
    expect(
      rawItems.map(([n, l]) => `${n}: ${l.trim()}`),
      "estas chamadas ao WAHA não têm teto de relógio — com o WAHA fora do ar elas penduram a requisição até o limite do runtime",
    ).toEqual([]);
  });
});

describe("WAHA response bodies never enter exceptions", () => {
  const BODY_SENSITIVE =
    '{"error":"session config","phone":"+5511987654321","webhook":' +
    '{"url":"https://crm.exemplo.com/api/v1/webhooks/waha","hmac":{"key":"seg' +
    'redo-do-hmac"}},"apiKey":"a1b2c3d4"}';
  const NEEDLES = ["+5511987654321", "segredo-do-hmac", "a1b2c3d4", "crm.exemplo.com"];

  let broken: Server;
  let brokenUrl = "";

  beforeAll(async () => {
    broken = createServer((_req, res) => {
      res.writeHead(500, { "content-type": "application/json" });
      res.end(BODY_SENSITIVE);
    });
    await new Promise<void>((r) => broken.listen(0, "127.0.0.1", r));
    brokenUrl = `http://127.0.0.1:${(broken.address() as AddressInfo).port}`;
  });

  afterAll(async () => {
    await new Promise<void>((r) => broken.close(() => r()));
  });

  const CALLS: Array<[string, (c: WahaClient) => Promise<unknown>]> = [
    ["startSession", (c) => c.startSession("sessao")],
    ["stopSession", (c) => c.stopSession("sessao")],
    ["logoutSession", (c) => c.logoutSession("sessao")],
    ["deleteSession", (c) => c.deleteSession("sessao")],
    ["getSessionQr", (c) => c.getSessionQr("sessao")],
    ["sendMessage", (c) => c.sendMessage("sessao", "5511999@c.us", "oi")],
    ["checkContactExists", (c) => c.checkContactExists("sessao", "5511999999999")],
    [
      "sendContactVcard",
      (c) =>
        c.sendContactVcard("sessao", "5511999@c.us", [
          { fullName: "F", phoneNumber: "+5511999999999", whatsappId: "5511999@c.us", vcard: "x" },
        ]),
    ],
    [
      "sendMedia",
      (c) => c.sendMedia("sessao", "5511999@c.us", { endpoint: "sendImage", payload: {} }),
    ],
  ];

  it.each(CALLS)("⭐ %s: error messages contain no WAHA response content", async (_name, fn) => {
    const c = new WahaClient(brokenUrl, "chave-de-teste", { tetoMs: 3_000 });
    const { erro: errorLocal5 } = await measure(() => fn(c));

    expect(errorLocal5, "a chamada não lançou — o caso ficaria verde sem medir").not.toBe("");
    for (const needle of NEEDLES) {
      expect(errorLocal5, `a exceção carrega "${needle}", que veio do corpo do WAHA`).not.toContain(needle);
    }
  });

  it.each(CALLS)("%s: STATUS remains in the message", async (_nameLocal, fn) => {
    // Sem esta metade, jogar a mensagem inteira fora passaria — e aí ninguém
    // mais distingue 401 (credencial errada) de 500 (o WAHA quebrou).
    const c = new WahaClient(brokenUrl, "chave-de-teste", { tetoMs: 3_000 });
    const { erro: errorLocal6 } = await measure(() => fn(c));
    expect(errorLocal6, "o status sumiu junto com o corpo — o diagnóstico foi a zero").toContain("500");
  });

  it("⭐ No response body is interpolated into exceptions in this file", async () => {
    const { readFileSync } = await import("node:fs");
    const { join } = await import("node:path");
    const sourceLocal = readFileSync(join(process.cwd(), "lib/waha/client.ts"), "utf8");

    expect(sourceLocal, "a sonda não achou nenhum `new Error(` — ela está cega").toContain("new Error(");

    const leaking = sourceLocal
      .split("\n")
      .map((l, i) => [i + 1, l] as const)
      .filter(([, l]) => /new Error\(/.test(l) && /\$\{\s*(body|corpo|texto)\b/.test(l));
    expect(
      leaking.map(([n, l]) => `${n}: ${l.trim()}`),
      "estas exceções carregam o corpo devolvido pelo WAHA, e ele sai na resposta da nossa API pelas rotas de channel-sessions",
    ).toEqual([]);
  });
});

describe("Sessions: known conflicts converge only with identity and postcondition", () => {
  type Step = { method: string; path: string; status: number; body?: unknown };
  const name = "qa/session";
  const sessionPath = "/api/sessions/qa%2Fsession";
  const config = { ignore: { status: true, broadcast: true, channels: true, groups: true } };
  const session = (status = "STOPPED", extra: Record<string, unknown> = {}) =>
    ({ name, status, config, engine: { engine: "NOWEB" }, ...extra });
  const duplicate = { statusCode: 422, error: "Unprocessable Entity", message: `Session '${name}' already exists. Use PUT to update it.` };
  const create = (status = 201, body: unknown = session()): Step => ({ method: "POST", path: "/api/sessions", status, body });
  const read = (body: unknown = session(), status = 200): Step => ({ method: "GET", path: sessionPath, status, body });
  const start: Step = { method: "POST", path: `${sessionPath}/start`, status: 201, body: session("STARTING") };

  async function receive(steps: Step[], run: (client: WahaClient, seen: string[]) => Promise<void>) {
    const seen: string[] = [];
    const unexpected: string[] = [];
    const server = createServer((req, res) => {
      const call = `${req.method} ${req.url}`;
      seen.push(call);
      const next = steps.shift();
      if (!next || next.method !== req.method || next.path !== req.url || req.headers["x-api-key"] !== "plaintext-local") {
        unexpected.push(call);
        res.writeHead(500).end();
        return;
      }
      res.writeHead(next.status, { "content-type": "application/json" });
      res.end(JSON.stringify(next.body));
    });
    await new Promise<void>((resolve) => server.listen(0, "127.0.0.1", resolve));
    try {
      await run(new WahaClient(`http://127.0.0.1:${(server.address() as AddressInfo).port}`, "plaintext-local"), seen);
      expect(unexpected).toEqual([]);
      expect(steps).toEqual([]);
    } finally {
      server.closeAllConnections();
      await new Promise<void>((resolve) => server.close(() => resolve()));
    }
  }

  it("Known create 422 with compatible GET, start and correct GET converges without PUT", async () => {
    await receive([create(422, duplicate), read(), start, read(session("SCAN_QR_CODE"))], async (c) => {
      await expect(c.startSession(name)).resolves.toMatchObject({ status: "SCAN_QR_CODE" });
    });
  });

  it.each([409, 422])("Unknown create %i never becomes success or PUT", async (status) => {
    await receive([create(status, { statusCode: status, message: "invalid apiKey=private-secret" })], async (c) => {
      const error = await c.startSession(name).catch((e: unknown) => e);
      expect(error).toBeInstanceOf(Error);
      expect((error as Error).message).toBe(`waha_create_${status}`);
    });
  });

  it.each([
    ["outra identidade", { name: "outra" }],
    ["outro engine", { engine: { engine: "WEBJS" } }],
    ["config inválida", { config: null }],
    ["outra chave do filtro incompatível", { config: { ignore: { status: false } } }],
  ])("Create conflict with %s fails without taking the session", async (_label, extra) => {
    await receive([create(422, duplicate), read(session("STOPPED", extra))], async (c) => {
      await expect(c.startSession(name)).rejects.toThrow("waha_create_422");
    });
  });

  it("2xx also requires GET; initial STARTING cannot conceal FAILED", async () => {
    await receive([create(), read(), start, read(session("FAILED"))], async (c) => {
      await expect(c.startSession(name)).rejects.toThrow("waha_start_201");
    });
  });

  it("Known start 422 converges only with active state on the correct session", async () => {
    const conflict = { ...start, status: 422, body: { statusCode: 422, error: "Unprocessable Entity", message: `Session '${name}' is already started.` } };
    await receive([create(), read(), conflict, read(session("WORKING"))], async (c) => {
      await expect(c.startSession(name)).resolves.toMatchObject({ status: "WORKING" });
    });
  });

  it.each(["STOPPED", "FAILED"])("Start in %s is not convergence", async (status) => {
    const conflict = { ...start, status: 422, body: { statusCode: 422, error: "Unprocessable Entity", message: `Session '${name}' is already started.` } };
    await receive([create(), read(), conflict, read(session(status))], async (c) => {
      await expect(c.startSession(name)).rejects.toThrow("waha_start_422");
    });
  });

  for (const operation of ["stop", "logout", "delete"] as const) {
    const call = (c: WahaClient) => operation === "stop" ? c.stopSession(name) : operation === "logout" ? c.logoutSession(name) : c.deleteSession(name);
    const operationStep = (status: number, body: unknown = {}) => ({ method: operation === "delete" ? "DELETE" : "POST", path: operation === "delete" ? sessionPath : `${sessionPath}/${operation}`, status, body });
    it.each([409, 422])(`${operation} %i sem corpo conhecido mantém erro`, async (status) => {
      await receive([operationStep(status, { statusCode: status, message: "private-secret" })], async (c) => {
        await expect(call(c)).rejects.toThrow(`waha_${operation}_${status}`);
      });
    });
    it(`${operation} 2xx com sessão ainda WORKING falha`, async () => {
      await receive([operationStep(200), read(session("WORKING"))], async (c) => {
        await expect(call(c)).rejects.toThrow(`waha_${operation}_200`);
      });
    });
    it(`${operation} 2xx converge após leitura da pós-condição`, async () => {
      const final = operation === "delete" ? read({ statusCode: 404, message: "Session not found", error: "Not Found" }, 404) : read(session("STOPPED", { me: null }));
      await receive([operationStep(200), final], async (c) => {
        await expect(call(c)).resolves.toBeUndefined();
      });
    });
  }

  it("STOPPED logout with paired identity still present is not logged out", async () => {
    await receive([{ method: "POST", path: `${sessionPath}/logout`, status: 200 }, read(session("STOPPED", { me: { id: "paired" } }))], async (c) => {
      await expect(c.logoutSession(name)).rejects.toThrow("waha_logout_200");
    });
  });

  it("Delete 404 requires GET-confirmed absence", async () => {
    const absent = { statusCode: 404, message: "Session not found", error: "Not Found" };
    await receive([{ method: "DELETE", path: sessionPath, status: 404, body: absent }, read(absent, 404)], async (c) => {
      await expect(c.deleteSession(name)).resolves.toBeUndefined();
    });
  });
  it("Active logout restarted in STARTING without me respects upstream contract", async () => {
    await receive([{ method: "POST", path: `${sessionPath}/logout`, status: 200 }, read(session("STARTING", { me: null }))], async (c) => {
      await expect(c.logoutSession(name)).resolves.toBeUndefined();
    });
  });

  it("Post-start GET rejects changed engine even with WORKING", async () => {
    await receive([create(), read(), start, read(session("WORKING", { engine: { engine: "WEBJS" } }))], async (c) => {
      await expect(c.startSession(name)).rejects.toThrow("waha_start_201");
    });
  });

  it("Convergence never PUTs over an incompatible engine", async () => {
    await receive([read(session("STOPPED", { config: {}, engine: { engine: "WEBJS" } }))], async (c) => {
      await c.convergirConfigDaSessao(name);
    });
  });

  it("STOPPED sessions without engine use server version; unknown version allows an attempt", async () => {
    await receive([
      create(), read(session("STOPPED", { engine: {} })),
      { method: "GET", path: "/api/server/version", status: 200, body: { version: "2027.1.0", tier: "CORE", engine: "NOWEB" } },
      start, read(session("SCAN_QR_CODE")),
    ], async (c) => {
      await expect(c.startSession(name)).resolves.toMatchObject({ status: "SCAN_QR_CODE" });
    });
  });

  it.each([409, 422])("Unknown start %i fails even if the server reports desired state", async (status) => {
    await receive([create(), read(), { ...start, status, body: { statusCode: status, error: "Unprocessable Entity", message: "invalid payload" } }], async (c) => {
      await expect(c.startSession(name)).rejects.toThrow(`waha_start_${status}`);
    });
  });

  it.each(["stop", "logout", "delete"] as const)("%s rejects divergent GET identity", async (operation) => {
    const step = { method: operation === "delete" ? "DELETE" : "POST", path: operation === "delete" ? sessionPath : `${sessionPath}/${operation}`, status: 200 };
    await receive([step, read(session("STOPPED", { name: "outra", me: null }))], async (c) => {
      const call = operation === "stop" ? c.stopSession(name) : operation === "logout" ? c.logoutSession(name) : c.deleteSession(name);
      await expect(call).rejects.toThrow(`waha_${operation}_200`);
    });
  });

  it("Gateway 404 without envelope does not confirm delete", async () => {
    await receive([{ method: "DELETE", path: sessionPath, status: 200 }, read({ message: "route not found" }, 404)], async (c) => {
      await expect(c.deleteSession(name)).rejects.toThrow("waha_delete_404");
    });
  });

  it("Conflict envelope naming another session does not authorize start", async () => {
    await receive([create(422, { ...duplicate, message: "Session 'outra' already exists. Use PUT to update it." })], async (c) => {
      await expect(c.startSession(name)).rejects.toThrow("waha_create_422");
    });
  });

  it("Granular entry starts an existing session without create or PUT", async () => {
    await receive([start, read(session("SCAN_QR_CODE"))], async (c) => {
      await expect(c.startExistingSession(name)).resolves.toMatchObject({ name, status: "SCAN_QR_CODE" });
    });
  });

});
