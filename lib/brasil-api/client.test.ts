import { describe, expect, it } from "vitest";

import { createBrasilApiClient } from "./client";

const CNPJ = "00000000000191";

/** Captura o `init` do fetch e devolve uma resposta mínima que o Zod aceita. */
function espiao() {
  const chamadas: Array<{ url: string; headers: Headers }> = [];
  const fetchFn = (async (url: string | URL | Request, init?: RequestInit) => {
    chamadas.push({ url: String(url), headers: new Headers(init?.headers) });
    return new Response(JSON.stringify({ cnpj: CNPJ, razao_social: "BANCO DO BRASIL SA" }), {
      status: 200,
      headers: { "content-type": "application/json" },
    });
  }) as unknown as typeof fetch;
  return { chamadas, fetchFn };
}

describe("cliente da BrasilAPI", () => {
  it("manda um User-Agent próprio — o padrão do Node, `node`, é recusado pela BrasilAPI", async () => {
    const { chamadas, fetchFn } = espiao();

    const r = await createBrasilApiClient({ fetchFn }).lookupCnpj(CNPJ);

    expect(r.ok).toBe(true);
    expect(chamadas).toHaveLength(1);

    // Ausente aqui vira `node` no fio: o Node preenche sozinho.
    const ua = chamadas[0]!.headers.get("user-agent");
    expect(ua, "sem User-Agent o Node manda `node`, que a BrasilAPI recusa").toBeTruthy();
    expect(ua!.trim().length, "User-Agent vazio é recusado pela BrasilAPI").toBeGreaterThan(0);
    expect(ua!.trim().toLowerCase(), "`node` é o padrão do Node e a BrasilAPI o recusa").not.toBe(
      "node",
    );
  });

  it("aceita o CNPJ alfanumérico da Receita na consulta (#3495)", async () => {
    const { chamadas, fetchFn } = espiao();

    const r = await createBrasilApiClient({ fetchFn }).lookupCnpj("12ABC34501DE35");

    expect(r.ok).toBe(true);
    expect(chamadas).toHaveLength(1);
    expect(chamadas[0]!.url).toContain("/cnpj/v1/12ABC34501DE35");
  });

  it("ainda distingue 404 de erro de upstream", async () => {
    // Controle de que o espião não está mascarando o tratamento de status: a
    // tela precisa separar "CNPJ não existe" de "não consegui consultar".
    const naoEncontrado = (async () =>
      new Response("", { status: 404 })) as unknown as typeof fetch;
    const recusado = (async () => new Response("", { status: 403 })) as unknown as typeof fetch;

    const a = await createBrasilApiClient({ fetchFn: naoEncontrado }).lookupCnpj(CNPJ);
    const b = await createBrasilApiClient({ fetchFn: recusado }).lookupCnpj(CNPJ);

    expect(a).toMatchObject({ ok: false, code: "not_found" });
    expect(b).toMatchObject({ ok: false, code: "upstream_error", status: 403 });
  });
});
