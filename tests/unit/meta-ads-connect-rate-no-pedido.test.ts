import { afterEach, describe, expect, it, vi } from "vitest";

import { lerInsights } from "@/lib/plataformas-de-anuncio/meta/insights";

function camposPedidos(urls: string[]): string[] {
  const primeira = urls[0];
  if (!primeira) throw new Error("esperava ao menos uma requisição");
  return (new URL(primeira).searchParams.get("fields") ?? "").split(",");
}

function capturarUrlsDoPedido(): string[] {
  const urls: string[] = [];
  vi.stubGlobal(
    "fetch",
    vi.fn(async (url: string | URL) => {
      urls.push(String(url));
      return new Response(JSON.stringify({ data: [] }), {
        status: 200,
        headers: { "content-type": "application/json" },
      });
    }),
  );
  return urls;
}

afterEach(() => {
  vi.unstubAllGlobals();
});

describe("pedido de insights com os campos do Connect rate", () => {
  it("pede `actions` e `inline_link_clicks` sem acrescentar requisição", async () => {
    const urls = capturarUrlsDoPedido();

    const leitura = await lerInsights("token-de-teste", "act_1", "2026-09-01", "2026-09-30");

    expect(leitura.ok).toBe(true);
    const campos = camposPedidos(urls);
    expect(campos).toContain("actions");
    expect(campos).toContain("inline_link_clicks");
    // UMA requisição e só: é o mesmo pedido de antes, com dois nomes a mais.
    expect(urls).toHaveLength(1);
    expect(urls[0]).toContain("level=campaign");
  });

  it("não perde nenhum campo que a tela já pedia", async () => {
    const urls = capturarUrlsDoPedido();

    await lerInsights("token-de-teste", "act_1", "2026-09-01", "2026-09-30");

    expect(camposPedidos(urls)).toEqual(
      expect.arrayContaining([
        "campaign_id",
        "campaign_name",
        "spend",
        "impressions",
        "reach",
        "cpm",
        "ctr",
        "frequency",
        "cpc",
        "results",
        "cost_per_result",
        "video_play_actions",
        "video_thruplay_watched_actions",
      ]),
    );
  });
});
