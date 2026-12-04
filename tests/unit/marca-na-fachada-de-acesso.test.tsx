import { renderToStaticMarkup } from "react-dom/server";
import { beforeEach, describe, expect, it, vi } from "vitest";

import type { OutputBranding } from "@/lib/branding/saida";

const brandOfOutput = vi.hoisted(() => vi.fn());
vi.mock("@/lib/branding/saida", () => ({ outputBranding: brandOfOutput }));
vi.mock("next/headers", () => ({ headers: async () => new Headers() }));
vi.mock("@/lib/supabase/server", () => ({
  createClient: vi.fn(async () => ({
    auth: { getUser: vi.fn(async () => ({ data: { user: null } })) },
  })),
}));

const BRAND: OutputBranding = {
  nome: "Vendas Turbo",
  logoUrl: null,
  accent: "#2f6f4e",
  accentFg: "#ffffff",
  origens: { nome: "banco", cor: "banco" },
};

async function fachada(brand: OutputBranding): Promise<string> {
  brandOfOutput.mockResolvedValue(brand);
  const { default: PublicLayout } = await import("@/app/(public)/layout");
  return renderToStaticMarkup(await PublicLayout({ children: <p>formulário</p> }));
}

describe("the shell of the access screens", () => {
  beforeEach(() => {
    vi.resetModules();
    brandOfOutput.mockReset();
  });

  it("with a configured logo, the facade draws it", async () => {
    const html = await fachada({ ...BRAND, logoUrl: "https://cdn.exemplo.test/revenda.png" });

    expect(html).toContain('src="https://cdn.exemplo.test/revenda.png"');

    expect(html).toContain('alt="Vendas Turbo"');


    expect(html).toContain("formulário");
  });

  it("no logo, no image — and never an empty `src`", async () => {
    const html = await fachada(BRAND);

    expect(html).not.toContain("<img");
    expect(html).toContain("formulário");
  });

  it("the facade solves the brand WITHOUT organization — that's what `null` declares there", async () => {
    await fachada(BRAND);

    expect(brandOfOutput).toHaveBeenCalledWith(null);
  });
});
