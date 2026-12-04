import { afterEach, describe, expect, it, vi } from "vitest";

vi.mock("@/lib/automation/outbound-ip", () => ({
  assertSafeResolvedDestination: vi.fn(async (host: string) => {
    if (host === "interno.example") throw new Error("unsafe_url:private_ip");
  }),
}));

import { fetchFeedFromUrl } from "@/lib/catalogo/feed-remoto";

afterEach(() => vi.unstubAllGlobals());

describe("buscarFeedDaUrl — outbound guard", () => {
  it("cloud metadata addresses are rejected without requests", async () => {
    const search = vi.fn();
    vi.stubGlobal("fetch", search);

    const r = await fetchFeedFromUrl("http://169.254.169.254/latest/meta-data/");

    expect(r.ok).toBe(false);
    expect(search).not.toHaveBeenCalled();
  });

  it("public hostname resolving internally is rejected without requests", async () => {
    const search = vi.fn();
    vi.stubGlobal("fetch", search);

    const r = await fetchFeedFromUrl("https://interno.example/feed.json");

    expect(r.ok).toBe(false);
    expect(search).not.toHaveBeenCalled();
  });

  it("internal redirects are rejected BEFORE the second fetch", async () => {
    const search = vi.fn(async () => new Response(null, { status: 302, headers: { location: "https://interno.example/x" } }));
    vi.stubGlobal("fetch", search);

    const r = await fetchFeedFromUrl("https://revenda.example/feed.json");

    expect(r.ok).toBe(false);
    expect(search).toHaveBeenCalledTimes(1);
  });

  it("control: reads a small public feed", async () => {
    vi.stubGlobal("fetch", vi.fn(async () => new Response('[{"id":"SKU-1"}]', { status: 200 })));

    const r = await fetchFeedFromUrl("https://revenda.example/feed.json");

    expect(r).toEqual({ ok: true, texto: '[{"id":"SKU-1"}]' });
  });
});
