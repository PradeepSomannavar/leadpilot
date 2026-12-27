import { describe, expect, it, vi } from "vitest";

import type * as Instalacao from "@/lib/branding/installation";

vi.mock("next/font/local", () => ({ default: () => ({ variable: "" }) }));
vi.mock("next/headers", () => ({ headers: vi.fn() }));
vi.mock("@/lib/branding/installation", async (original) => ({
  ...(await original<typeof Instalacao>()),
  installationBranding: vi.fn().mockResolvedValue({ app_name: "Central", favicon_path: "platform/x.png" }),
}));

import { generateMetadata } from "@/app/layout";

describe("metadata do app no iPhone", () => {
  it("declara o ícone de 180 com o mesmo sufixo do manifest e o nome curto da instalação", async () => {
    const meta = await generateMetadata();
    expect(meta.icons).toMatchObject({ apple: "/app-icon/180?v=platform%2Fx.png" });
    expect(meta.appleWebApp).toMatchObject({ capable: true, title: meta.applicationName });
  });
});
