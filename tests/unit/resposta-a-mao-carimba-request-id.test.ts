// @vitest-environment node
import { describe, expect, it } from "vitest";
import { readdirSync, readFileSync } from "node:fs";
import { join, relative, sep } from "node:path";
import { NextResponse } from "next/server";

const ROOT = join(__dirname, "..", "..");

const UUID = /^[0-9a-f]{8}-[0-9a-f]{4}-[0-9a-f]{4}-[0-9a-f]{4}-[0-9a-f]{12}$/i;

async function withId(): Promise<
  (response: Response, reqOuId: Request | string | null | undefined) => Response
> {
  const mod = await import("@/lib/api/wrappers");
  if (typeof mod.comIdDaRequisicao !== "function") {
    throw new Error(
      "comIdDaRequisicao não existe em lib/api/wrappers — resposta montada à mão sem carimbo (#4107)",
    );
  }
  return mod.comIdDaRequisicao;
}

function order(id?: string): Request {
  const headers = id ? { "x-request-id": id } : undefined;
  return new Request("http://x/api/v1/algo", { headers });
}

describe("comIdDaRequisicao", () => {
  it("stamps the id that came in the request — the same as the route records in the log", async () => {
    const carimbar = await withId();
    const id = "11111111-1111-4111-8111-111111111111";
    const response = carimbar(new Response("csv", { status: 200 }), order(id));
    expect(response.headers.get("X-Request-Id")).toBe(id);
  });

  it("the id is the SAME as ok() puts: hand assembly header == id that the route resolved", async () => {
    const mod = await import("@/lib/api/wrappers");
    const id = "6aaaaaaaa-aaaa-4aaa-8aaa-aaaaaaaaaaaa";
    const hand = mod.comIdDaRequisicao(new Response("csv"), order(id));
    const wrapper = mod.ok({ ok: true }, { requestId: id });
    expect(hand.headers.get("X-Request-Id")).toBe(wrapper.headers.get("X-Request-Id"));
  });

  it("does not change the ID that the route has already stamped: hers is valid (it is the one that was audited)", async () => {
    const carimbar = await withId();
    const response = carimbar(
      new Response("ok", {
        status: 200,
        headers: { "X-Request-Id": "33333333-3333-4333-8333-333333333333" },
      }),
      order("22222222-2222-4222-8222-222222222222"),
    );
    expect(response.headers.get("X-Request-Id")).toBe("33333333-3333-4333-8333-333333333333");
  });

  it("accepts the requestId resolved by the direct route, without the request", async () => {
    const carimbar = await withId();
    const response = carimbar(new Response(null, { status: 503 }), "44444444-4444-4444-8444-444444444444");
    expect(response.headers.get("X-Request-Id")).toBe("44444444-4444-4444-8444-444444444444");
  });

  it("immutable headers (Response.redirect): rewrites keeping status and location", async () => {
    const carimbar = await withId();
    const id = "55555555-5555-4555-8555-555555555555";
    const base = Response.redirect("https://destino.exemplo/ok", 302);

    expect(() => base.headers.set("X-Request-Id", "x")).toThrow(TypeError);

    const response = carimbar(base, order(id));

    expect(response.status).toBe(302);
    expect(response.headers.get("location")).toBe("https://destino.exemplo/ok");
    expect(response.headers.get("X-Request-Id")).toBe(id);
  });

  it("NextResponse.redirect with cookie: keeps status, location and cookies, and continues NextResponse", async () => {
    const carimbar = await withId();
    const id = "55555555-5555-4555-8555-555555555555";
    const base = NextResponse.redirect("https://destino.exemplo/ok", 302);
    base.cookies.set("vinculo", "valor", { path: "/" });

    const response = carimbar(base, order(id));

    expect(response.status).toBe(302);
    expect(response.headers.get("location")).toBe("https://destino.exemplo/ok");
    expect(response.headers.get("X-Request-Id")).toBe(id);

    expect(() => (response as NextResponse).cookies.set("outro", "1", { path: "/" })).not.toThrow();
  });

  it("it doesn't change the body or the status: it just adds the header", async () => {
    const carimbar = await withId();
    const response = carimbar(new Response("corpo-original", { status: 418 }), order());
    expect(response.status).toBe(418);
    expect(await response.text()).toBe("corpo-original");
  });

  it("without id in the request or in the route: one is born, and the response comes out with a header", async () => {
    const carimbar = await withId();
    const response = carimbar(new Response(null, { status: 404 }), order());
    expect(response.headers.get("X-Request-Id")).toMatch(UUID);
  });
});


const ASSEMBLY =
  /(?<![\w.$])(new\s+(?:Next)?Response|(?:Next)?Response\.(?:json|redirect))\s*\(/g;

const EXCEPTIONS: Record<string, string> = {
  "app/api/v1/webhooks/cadencia-pixel/[token]/route.ts":
    "Pixel 1x1 carregado pelo cliente de e-mail do lead: a rota não grava requestId em log nem em auditoria, e quem recebe a imagem não lê cabeçalho. Carimbar aqui publicaria um id sem registro — o defeito do #3971 ao contrário.",
  "app/api/v1/webhooks/cadencia-descadastro/[token]/route.ts":
    "Página pública de descadastro (GET/HEAD/POST sem sessão, token assinado como credencial): o audit `lgpd.consent_changed` não carrega requestId e as linhas de log da rota também não. Diferente dos exports e callbacks, não há registro com que correlacionar — carimbar seria um id órfão.",
};

function routes(dir = join(ROOT, "app", "api")): string[] {
  const output: string[] = [];
  for (const entry of readdirSync(dir, { withFileTypes: true })) {
    const path = join(dir, entry.name);
    if (entry.isDirectory()) output.push(...routes(path));
    else if (entry.name === "route.ts") output.push(path);
  }
  return output;
}


function endOfCall(source: string, opens: number): number {
  let fundura = 0;
  for (let i = opens; i < source.length; i++) {
    if (source[i] === "(") fundura++;
    else if (source[i] === ")") {
      fundura--;
      if (fundura === 0) return i;
    }
  }
  return -1;
}

type Assembly = { linha: number; trecho: string; carimbada: boolean };

function montagensHand(source: string): Assembly[] {
  const achadas: Assembly[] = [];
  ASSEMBLY.lastIndex = 0;
  let find: RegExpExecArray | null;
  while ((find = ASSEMBLY.exec(source)) !== null) {
    const index = find.index;
    const startOfRow = source.lastIndexOf("\n", index) + 1;
    const endOfRow = source.indexOf("\n", index);
    const row = source.slice(startOfRow, endOfRow === -1 ? source.length : endOfRow);

    if (/^\s*(\/\/|\*|\/\*)/.test(row)) continue;

    const before = source.slice(0, index).replace(/\s+$/, "");
    const embrulhada = before.endsWith("comIdDaRequisicao(");

    const opens = index + find[0].length - 1;
    const closes = endOfCall(source, opens);
    const call = closes === -1 ? find[0] : source.slice(index, closes + 1);
    const carimbaInCall = /X-Request-Id/i.test(call);

    achadas.push({
      linha: source.slice(0, index).split("\n").length,
      trecho: find[0].replace(/\s+/g, " "),
      carimbada: embrulhada || carimbaInCall,
    });
  }
  return achadas;
}

function measure(file: string) {
  const source = readFileSync(file, "utf8");
  return {
    arquivo: relative(ROOT, file).split(sep).join("/"),
    montagens: montagensHand(source),
  };
}

describe("ratchet #4107: hand-assembled response under app/api stamps the X-Request-Id", () => {
  const measurements = routes().map(measure);
  const withAssembly = measurements.filter((m) => m.montagens.length > 0);

  it("the scan sees the routes (otherwise the test would pass without measuring anything)", () => {
    expect(measurements.length).toBeGreaterThan(100);
    expect(withAssembly.length).toBeGreaterThan(30);
  });

  it("no assembly by hand is left without a stamp, apart from the declared exceptions", () => {
    const withoutStamp = withAssembly
      .filter((m) => !(m.arquivo in EXCEPTIONS))
      .map((m) => {
        const soltas = m.montagens.filter((x) => !x.carimbada);
        if (soltas.length === 0) return null;
        return `${m.arquivo}: ${soltas.map((x) => `L${x.linha} (${x.trecho})`).join(", ")}`;
      })
      .filter((x): x is string => x !== null);

    expect(withoutStamp).toEqual([]);
  });

  it("every exception exists, has a written reason and still mounts a response (otherwise the list lies)", () => {
    const problems = Object.entries(EXCEPTIONS).flatMap(([file, reason]) => {
      const measurement = measurements.find((m) => m.arquivo === file);
      const errors: string[] = [];
      if (!measurement) errors.push(`${file}: arquivo não existe mais — remova a exceção`);
      else if (measurement.montagens.length === 0)
        errors.push(`${file}: não monta mais resposta à mão — remova a exceção`);
      if (reason.trim().length < 40) errors.push(`${file}: motivo curto demais para ser um critério`);
      return errors;
    });

    expect(problems).toEqual([]);
  });
});
