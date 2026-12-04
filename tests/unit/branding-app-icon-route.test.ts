import { beforeEach, describe, expect, it, vi } from "vitest";
const mocks = vi.hoisted(() => ({
  limite: vi.fn(),
  marca: vi.fn(),
  linha: vi.fn(),
  arquivo: vi.fn(),
  render: vi.fn(),
}));
vi.mock("@/lib/ai/dispatcher/rate-limit", () => ({ checkRateLimit: mocks.limite }));
vi.mock("@/lib/branding/saida", () => ({ outputBranding: mocks.marca }));
vi.mock("@/lib/branding/instalacao", () => ({ installationBranding: mocks.linha }));
vi.mock("@/lib/branding/icone-do-app", () => ({
  readIconFile: mocks.arquivo,
  generateAppIcon: mocks.render,
}));
import { GET } from "@/app/app-icon/[size]/route";
import { isPublicPath } from "@/lib/auth/public-paths";
beforeEach(() => {
  vi.clearAllMocks();
  mocks.limite.mockResolvedValue({ allowed: true });
  mocks.marca.mockResolvedValue({ nome: "Central" });
  mocks.linha.mockResolvedValue({ favicon_path: "platform/arquivo.png" });
  mocks.arquivo.mockResolvedValue("data:image/png;base64,imagem");
  mocks.render.mockResolvedValue(new ArrayBuffer(32));
});
describe("public app icon, without choosing tenant", () => {
  it.each([
    ["192", 192, 1],
    ["512", 512, 1],
    ["180", 180, 0.8],
    ["maskable", 512, 0.56],
  ] as const)("%s is public before login and returns limited image", async (size, side, content) => {
    expect(isPublicPath(`/app-icon/${size}`)).toBe(true);
    const answer = await GET(new Request(`https://crm.example/app-icon/${size}`), {
      params: Promise.resolve({ size }),
    });
    expect(answer.status).toBe(200);
    expect(answer.headers.get("content-type")).toBe("image/png");
    expect(mocks.marca).toHaveBeenCalledWith(null);
    expect(mocks.render).toHaveBeenCalledWith(
      side,
      { nome: "Central" },
      "data:image/png;base64,imagem",
      content,
    );
  });
  it("other sizes and subpaths are not exempt from authentication", () => {
    expect(isPublicPath("/app-icon/64")).toBe(false);
    expect(isPublicPath("/app-icon/192/outro")).toBe(false);
    expect(isPublicPath("/app-icon/maskable/outro")).toBe(false);
    expect(isPublicPath("/app-icon/180x")).toBe(false);
  });
  it("validates the size before reading brand/Storage", async () => {
    const answer = await GET(new Request("https://crm.example/app-icon/999"), {
      params: Promise.resolve({ size: "999" }),
    });
    expect(answer.status).toBe(400);
    expect(mocks.marca).not.toHaveBeenCalled();
  });
  it("rate limit bars public processing and does not use raw IP in the key", async () => {
    mocks.limite.mockResolvedValue({ allowed: false });
    const answer = await GET(
      new Request("https://crm.example/app-icon/192", {
        headers: { "x-forwarded-for": "192.0.2.1" },
      }),
      { params: Promise.resolve({ size: "192" }) },
    );
    expect(answer.status).toBe(429);
    expect(mocks.render).not.toHaveBeenCalled();
    expect(mocks.limite.mock.calls[0]?.[0]).toMatch(/^app-icon:[a-f0-9]{64}$/);
  });
});
