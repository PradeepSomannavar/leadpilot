import { describe, expect, it, vi } from "vitest";

import { graphBaseUrl } from "@/lib/channels/meta/graph-base";
import { fetchLeadAnswers, pageForToken, FETCH_TIMEOUT_MS } from "./respostas-na-meta";

const LEADGEN = "1122334455667788";
const TOKEN = "token-da-pagina-que-le-adultos-".padEnd(40, "x");

function fetchThatResponds(body: unknown, status = 200) {
  const spy = vi.fn(
    async (_url: string, _init?: RequestInit) =>
      new Response(JSON.stringify(body), {
        status,
        headers: { "content-type": "application/json" },
      }),
  );
  return { espiao: spy, fetch: spy as unknown as typeof fetch };
}

describe("buscarRespostasDoLead", () => {
  it("returns normalized answers with canonical field key", async () => {
    const { espiao: spy, fetch } = fetchThatResponds({
      id: LEADGEN,
      field_data: [
        { name: "Full Name", values: ["Maria Aparecida Souza"] },
        { name: "phone_number", values: ["+55 11 98888-7777"] },
        { name: "Email", values: ["maria@exemplo.com.br"] },
        { name: "qual_o_seu_objetivo", values: ["Comprar", "Pesquisar"] },
      ],
    });

    const result = await fetchLeadAnswers({ leadgenId: LEADGEN, token: TOKEN }, { fetchImpl: fetch });

    expect(result.ok).toBe(true);
    if (!result.ok) return;
    expect(result.respostas).toEqual([
      { campo: "full_name", valor: "Maria Aparecida Souza" },
      { campo: "phone_number", valor: "+55 11 98888-7777" },
      { campo: "e_mail", valor: "maria@exemplo.com.br" },


      { campo: "qual_o_seu_objetivo", valor: "Comprar, Pesquisar" },
    ]);
    expect(spy).toHaveBeenCalledTimes(1);
  });

  it("sends token in header, NEVER URL", async () => {
    const { espiao: spy, fetch } = fetchThatResponds({ field_data: [{ name: "nome", values: ["Ana"] }] });

    await fetchLeadAnswers({ leadgenId: LEADGEN, token: TOKEN }, { fetchImpl: fetch });

    const [url, init] = spy.mock.calls[0]! as unknown as [string, RequestInit];

    expect(url).toBe(`${graphBaseUrl()}/${LEADGEN}?fields=field_data`);
    expect(url).not.toContain(TOKEN);
    expect(url).not.toContain("access_token");
    expect((init.headers as Record<string, string>).authorization).toBe(`Bearer ${TOKEN}`);


    expect(init.signal).toBeInstanceOf(AbortSignal);
    expect(FETCH_TIMEOUT_MS).toBeGreaterThan(0);
    expect(FETCH_TIMEOUT_MS).toBeLessThanOrEqual(10_000);
  });

  it("non-2xx status is NAMED failure with status detail and no answers", async () => {
    for (const status of [400, 401, 403, 500]) {
      const { fetch } = fetchThatResponds({ error: { message: "x" } }, status);
      const result = await fetchLeadAnswers({ leadgenId: LEADGEN, token: TOKEN }, { fetchImpl: fetch });
      expect(result.ok).toBe(false);
      if (result.ok) return;
      expect(result.motivo).toBe("recusada_pela_meta");
      expect(result.detalhe).toBe(`http_${status}`);
      expect(result).not.toHaveProperty("respostas");
    }
  });

  it("timeout is `tempo_esgotado`, not blank lead", async () => {
    const overflow = Object.assign(new Error("The operation was aborted due to timeout"), {
      name: "TimeoutError",
    });
    const fetchImpl = vi.fn(async () => {
      throw overflow;
    }) as unknown as typeof fetch;

    const result = await fetchLeadAnswers(
      { leadgenId: LEADGEN, token: TOKEN },
      { fetchImpl, tempoLimiteMs: 1234 },
    );

    expect(result).toEqual({ ok: false, motivo: "tempo_esgotado", detalhe: "1234ms" });
  });

  it("unreadable body, missing `field_data` and empty `field_data` have distinct names", async () => {
    const jsonBroken = vi.fn(async () => new Response("{nao-e-json", { status: 200 })) as unknown as typeof fetch;
    const withoutField = fetchThatResponds({ id: LEADGEN }).fetch;
    const empty = fetchThatResponds({ field_data: [{ name: "", values: [] }] }).fetch;

    const a = await fetchLeadAnswers({ leadgenId: LEADGEN, token: TOKEN }, { fetchImpl: jsonBroken });
    const b = await fetchLeadAnswers({ leadgenId: LEADGEN, token: TOKEN }, { fetchImpl: withoutField });
    const c = await fetchLeadAnswers({ leadgenId: LEADGEN, token: TOKEN }, { fetchImpl: empty });

    expect(a).toMatchObject({ ok: false, motivo: "resposta_ilegivel", detalhe: "json_invalido" });
    expect(b).toMatchObject({ ok: false, motivo: "resposta_ilegivel", detalhe: "sem_field_data" });
    expect(c).toMatchObject({ ok: false, motivo: "sem_respostas" });
  });

  it("without token never calls platform: local named rejection", async () => {
    const { espiao: spy, fetch } = fetchThatResponds({ field_data: [] });

    const result = await fetchLeadAnswers({ leadgenId: LEADGEN, token: "   " }, { fetchImpl: fetch });

    expect(result).toEqual({ ok: false, motivo: "sem_token_da_pagina" });
    expect(spy).not.toHaveBeenCalled();
  });
});

describe("paginaDoToken", () => {
  it("returns page readable by token, with token in header and outside URL", async () => {
    const { espiao: spy, fetch } = fetchThatResponds({ id: "1029384756", name: "Clínica" });
    expect(await pageForToken(TOKEN, { fetchImpl: fetch })).toEqual({ ok: true, pageId: "1029384756" });
    const [url, init] = spy.mock.calls[0]!;
    expect(url).toBe(`${graphBaseUrl()}/me?fields=id`);
    expect(url).not.toContain(TOKEN);
    expect((init?.headers as Record<string, string>).authorization).toBe(`Bearer ${TOKEN}`);
  });

  it("Meta-rejected token does not become page", async () => {
    const { fetch } = fetchThatResponds({ error: { code: 190 } }, 400);
    expect(await pageForToken(TOKEN, { fetchImpl: fetch })).toEqual({
      ok: false,
      motivo: "recusada_pela_meta",
      detalhe: "http_400",
    });
  });

  it("response without numeric id does not become page", async () => {
    const { fetch } = fetchThatResponds({ id: "abc" });
    expect((await pageForToken(TOKEN, { fetchImpl: fetch })).ok).toBe(false);
  });
});
