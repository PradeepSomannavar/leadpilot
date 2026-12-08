import { afterEach, describe, expect, it, vi } from "vitest";

import { readInsights } from "@/lib/plataformas-de-anuncio/meta/insights";

function fieldsOrders(urls: string[]): string[] {
  const first = urls[0];
  if (!first) throw new Error("esperava ao menos uma requisição");
  return (new URL(first).searchParams.get("fields") ?? "").split(",");
}

function capturarUrlsDoOrder(): string[] {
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

describe("request insights with Connect rate fields", () => {
  it("asks for `actions` and `inline_link_clicks` without adding request", async () => {
    const urls = capturarUrlsDoOrder();

    const reading = await readInsights("token-de-teste", "act_1", "2026-09-01", "2026-09-30");

    expect(reading.ok).toBe(true);
    const fields = fieldsOrders(urls);
    expect(fields).toContain("actions");
    expect(fields).toContain("inline_link_clicks");

    expect(urls).toHaveLength(1);
    expect(urls[0]).toContain("level=campaign");
  });

  it("does not lose any fields that the screen already requested", async () => {
    const urls = capturarUrlsDoOrder();

    await readInsights("token-de-teste", "act_1", "2026-09-01", "2026-09-30");

    expect(fieldsOrders(urls)).toEqual(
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
