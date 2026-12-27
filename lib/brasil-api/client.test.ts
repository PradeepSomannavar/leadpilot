import { describe, expect, it } from "vitest";

import { createBrasilApiClient } from "./client";

const CNPJ = "00000000000191";


function spy() {
  const calls: Array<{ url: string; headers: Headers }> = [];
  const fetchFn = (async (url: string | URL | Request, init?: RequestInit) => {
    calls.push({ url: String(url), headers: new Headers(init?.headers) });
    return new Response(JSON.stringify({ cnpj: CNPJ, razao_social: "BANCO DO BRASIL SA" }), {
      status: 200,
      headers: { "content-type": "application/json" },
    });
  }) as unknown as typeof fetch;
  return { chamadas: calls, fetchFn };
}

describe("BrasilAPI client", () => {
  it("sends a custom User-Agent because BrasilAPI rejects Node's default `node`", async () => {
    const { chamadas: calls, fetchFn } = spy();

    const r = await createBrasilApiClient({ fetchFn }).lookupCnpj(CNPJ);

    expect(r.ok).toBe(true);
    expect(calls).toHaveLength(1);


    const ua = calls[0]!.headers.get("user-agent");
    expect(ua, "sem User-Agent o Node manda `node`, que a BrasilAPI recusa").toBeTruthy();
    expect(ua!.trim().length, "User-Agent vazio é recusado pela BrasilAPI").toBeGreaterThan(0);
    expect(ua!.trim().toLowerCase(), "`node` é o padrão do Node e a BrasilAPI o recusa").not.toBe(
      "node",
    );
  });

  it("accepts Receita's alphanumeric CNPJ in lookups (#3495)", async () => {
    const { chamadas: calls, fetchFn } = spy();

    const r = await createBrasilApiClient({ fetchFn }).lookupCnpj("12ABC34501DE35");

    expect(r.ok).toBe(true);
    expect(calls).toHaveLength(1);
    expect(calls[0]!.url).toContain("/cnpj/v1/12ABC34501DE35");
  });

  it("still distinguishes 404 from upstream errors", async () => {


    const notFound = (async () =>
      new Response("", { status: 404 })) as unknown as typeof fetch;
    const refused = (async () => new Response("", { status: 403 })) as unknown as typeof fetch;

    const a = await createBrasilApiClient({ fetchFn: notFound }).lookupCnpj(CNPJ);
    const b = await createBrasilApiClient({ fetchFn: refused }).lookupCnpj(CNPJ);

    expect(a).toMatchObject({ ok: false, code: "not_found" });
    expect(b).toMatchObject({ ok: false, code: "upstream_error", status: 403 });
  });
});
