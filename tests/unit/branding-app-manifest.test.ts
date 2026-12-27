import { beforeEach, describe, expect, it, vi } from "vitest";
const mocks = vi.hoisted(() => ({ marca: vi.fn(), linha: vi.fn(), lingua: { valor: null as string | null } }));
vi.mock("next/headers", () => ({
  headers: async () => new Headers(mocks.lingua.valor ? { "accept-language": mocks.lingua.valor } : {}),
}));
vi.mock("@/lib/branding/exit", () => ({ outputBranding: mocks.marca }));
vi.mock("@/lib/branding/installation", () => ({ installationBranding: mocks.linha }));
import manifest, { dynamic } from "@/app/manifest";
beforeEach(() => {
  mocks.lingua.valor = null;
  mocks.marca.mockResolvedValue({ nome: "Central" });
  mocks.linha.mockResolvedValue(null);
});
describe("configurable icon manifest", () => {
  it("offers both real and maskable sizes, with runtime reading", async () => {
    const value = await manifest();
    expect(dynamic).toBe("force-dynamic");
    expect(value.icons).toEqual([
      { src: "/app-icon/192", sizes: "192x192", type: "image/png" },
      { src: "/app-icon/512", sizes: "512x512", type: "image/png" },
      { src: "/app-icon/maskable", sizes: "512x512", type: "image/png", purpose: "maskable" },
    ]);
  });
  it("has a stable identity equal to the start_url of those who have already installed", async () => {
    const value = await manifest();
    expect(value.id).toBe("/app");
    expect(value.start_url).toBe("/app");
    expect(value.description).toBeTruthy();
  });
  it("changing or removing the file changes the URLs without changing identity/start_url", async () => {
    mocks.linha.mockResolvedValueOnce({ favicon_path: "platform/primeiro.png" });
    const before = await manifest();
    mocks.linha.mockResolvedValueOnce({ favicon_path: "platform/segundo.png" });
    const after = await manifest();
    expect(before.icons?.[0]?.src).not.toBe(after.icons?.[0]?.src);
    expect(after.icons?.[0]?.src).toBe("/app-icon/192?v=platform%2Fsegundo.png");
    expect(after.icons?.[2]?.src).toBe("/app-icon/maskable?v=platform%2Fsegundo.png");
    expect((await manifest()).icons?.[0]?.src).toBe("/app-icon/192");
    expect(before.start_url).toBe(after.start_url);
    expect(before.scope).toBe(after.scope);
    expect(before.id).toBe(after.id);
  });
  it("the description follows the language of the device requested (there is no installation language)", async () => {
    expect((await manifest()).description).toBe("Support and sales over WhatsApp, on your phone too.");
    mocks.lingua.valor = "es-AR,es;q=0.9";
    expect((await manifest()).description).toBe("Support and sales over WhatsApp, on your phone too.");
  });
});
