import { describe, expect, it, vi } from "vitest";

import { createBrasilApiClient } from "@/lib/brasil-api/client";

function response(body: unknown, status = 200): Response {
  return new Response(JSON.stringify(body), {
    status,
    headers: { "content-type": "application/json" },
  });
}

const CEP_OK = {
  cep: "01310-100",
  state: "SP",
  city: "São Paulo",
  neighborhood: "Bela Vista",
  street: "Avenida Paulista",
  service: "open-cep",
};

describe("createBrasilApiClient().lookupCep", () => {
  it("queries /cep/v1 with an explicit User-Agent and returns the address", async () => {
    const fetchFn = vi.fn(async () => response(CEP_OK));
    const client = createBrasilApiClient({ fetchFn: fetchFn as unknown as typeof fetch });

    const result = await client.lookupCep("01310100");

    expect(result.ok).toBe(true);
    if (result.ok) {
      expect(result.data.city).toBe("São Paulo");
      expect(result.data.neighborhood).toBe("Bela Vista");
      expect(result.data.street).toBe("Avenida Paulista");
      expect(result.data.state).toBe("SP");
    }
    const [url, init] = fetchFn.mock.calls[0] as unknown as [string, RequestInit];
    expect(url).toBe("https://brasilapi.com.br/api/cep/v1/01310100");
    expect((init.headers as Record<string, string>)["User-Agent"]).toBe("self-hosted-crm/1.0");
  });

  it("accepts masked CEP: only digits enter the URL", async () => {
    const fetchFn = vi.fn(async () => response(CEP_OK));
    const client = createBrasilApiClient({ fetchFn: fetchFn as unknown as typeof fetch });

    await client.lookupCep("01310-100");

    const [url] = fetchFn.mock.calls[0] as unknown as [string];
    expect(url).toBe("https://brasilapi.com.br/api/cep/v1/01310100");
  });

  it("seven digits never reach the network: invalid_cep", async () => {
    const fetchFn = vi.fn(async () => response(CEP_OK));
    const client = createBrasilApiClient({ fetchFn: fetchFn as unknown as typeof fetch });

    const result = await client.lookupCep("0131010");

    expect(result).toMatchObject({ ok: false, code: "invalid_cep" });
    expect(fetchFn).not.toHaveBeenCalled();
  });

  it("404 becomes not_found without crashing the caller", async () => {
    const fetchFn = vi.fn(async () => response({ message: "CEP não encontrado" }, 404));
    const client = createBrasilApiClient({ fetchFn: fetchFn as unknown as typeof fetch });

    await expect(client.lookupCep("99999999")).resolves.toMatchObject({
      ok: false,
      code: "not_found",
      status: 404,
    });
  });

  it("service errors become upstream_error with status", async () => {
    const fetchFn = vi.fn(async () => response({ message: "boom" }, 500));
    const client = createBrasilApiClient({ fetchFn: fetchFn as unknown as typeof fetch });

    await expect(client.lookupCep("01310100")).resolves.toMatchObject({
      ok: false,
      code: "upstream_error",
      status: 500,
    });
  });

  it("network outage becomes upstream_error, not an exception", async () => {
    const fetchFn = vi.fn(async () => {
      throw new TypeError("fetch failed");
    });
    const client = createBrasilApiClient({ fetchFn: fetchFn as unknown as typeof fetch });

    await expect(client.lookupCep("01310100")).resolves.toMatchObject({
      ok: false,
      code: "upstream_error",
    });
  });

  it("timeout returns timeout, not an exception", async () => {
    const fetchFn = vi.fn(async () => {
      const error = new Error("aborted");
      error.name = "AbortError";
      throw error;
    });
    const client = createBrasilApiClient({ fetchFn: fetchFn as unknown as typeof fetch });

    await expect(client.lookupCep("01310100")).resolves.toMatchObject({
      ok: false,
      code: "timeout",
    });
  });

  it("neither city nor state is incomplete; city-only general CEP is valid", async () => {
    const empty = createBrasilApiClient({
      fetchFn: (async () => response({ cep: "01310-100" })) as unknown as typeof fetch,
    });
    await expect(empty.lookupCep("01310100")).resolves.toMatchObject({
      ok: false,
      code: "incomplete",
    });

    const cepGeneral = createBrasilApiClient({
      fetchFn: (async () =>
        response({ cep: "69000-000", city: "Manaus", state: "AM" })) as unknown as typeof fetch,
    });
    await expect(cepGeneral.lookupCep("69000000")).resolves.toMatchObject({ ok: true });
  });
});
