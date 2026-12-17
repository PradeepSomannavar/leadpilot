import { beforeEach, describe, expect, it, vi } from "vitest";

const { marcaDaSaida: brandOfOutput } = vi.hoisted(() => ({ marcaDaSaida: vi.fn() }));
vi.mock("@/lib/branding/exit", () => ({ outputBranding: brandOfOutput }));

vi.mock("@/lib/branding/installation", () => ({
  installationBranding: vi.fn().mockResolvedValue(null),
}));

vi.mock("next/headers", () => ({ headers: async () => new Headers() }));

import manifest, { dynamic } from "@/app/manifest";

beforeEach(() => {
  brandOfOutput.mockReset();
});

describe("name of the installed app accompanies the installation at runtime", () => {
  it("prevents us from committing to the brand of those who built the image", () => {
    expect(dynamic).toBe("force-dynamic");
  });

  it("reads name and short name of the facility brand, without choosing organization", async () => {
    brandOfOutput.mockResolvedValue({ nome: "Central de atendimento" });
    const current = await manifest();
    expect(current.name).toBe("Central de atendimento");
    expect(current.short_name).toBe("Central de atendimento");
    expect(brandOfOutput).toHaveBeenCalledWith(null);
  });

  it("new reading accompanies name change, preserving navigation identity", async () => {
    brandOfOutput.mockResolvedValueOnce({ nome: "Central anterior" });
    const before = await manifest();
    brandOfOutput.mockResolvedValueOnce({ nome: "Central atual" });
    const after = await manifest();
    expect(before.name).toBe("Central anterior");
    expect(after.name).toBe("Central atual");
    expect(after.short_name).toBe("Central atual");
    expect(after.start_url).toBe(before.start_url);
    expect(after.scope).toBe(before.scope);
  });

  it("declares background and theme color of the ruler, without media query (the manifest does not accept it)", async () => {
    brandOfOutput.mockResolvedValue({ nome: "Central" });
    const current = await manifest();
    expect(current.background_color).toMatch(/^#[0-9a-f]{6}$/i);
    expect(current.theme_color).toBe(current.background_color);
  });
});
