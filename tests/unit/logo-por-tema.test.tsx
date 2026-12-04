
import { afterEach, describe, expect, it, vi } from "vitest";
import { cleanup, fireEvent, render, screen, waitFor } from "@testing-library/react";
import { CampoDeLogo } from "@/components/branding/CampoDeLogo";
import { resolveLayeredBranding } from "@/lib/branding/resolve";
import { PRODUCT_SCALE } from "@/lib/branding/regua-do-produto";
vi.mock("next/navigation", () => ({ useRouter: () => ({ refresh: vi.fn() }) }));
vi.mock("sonner", () => ({ toast: { success: vi.fn(), error: vi.fn() } }));
afterEach(() => {
  cleanup();
  vi.unstubAllGlobals();
});
const light = "https://example.test/claro.png";
const darkLocal = "https://example.test/escuro.png";
const image = (theme: string) =>
  document.querySelector<HTMLImageElement>(`[data-previa-do-logo='${theme}'] img`)!;
function field(dark: string | null = null) {
  return render(
    <CampoDeLogo
      escopo="organizacao"
      logoDaCamada={{ url: light, escuraUrl: dark }}
      logoHerdado={null}
      origemDoHerdado="from the installation"
      nomeEmVigor="Business"
    />,
  );
}
describe("pair of logos and heritage", () => {
  it("inherits both logos when the organization defines neither", () => {
    const m = resolveLayeredBranding(
      [{ origem: "organizacao" }, { origem: "banco", logoUrl: light, logoDarkUrl: darkLocal }],
      PRODUCT_SCALE,
    );
    expect(m.logoUrl).toBe(light);
    expect(m.logoDarkUrl).toBe(darkLocal);
  });
  it("The organization's own logo blocks dark art from the other brand", () => {
    const m = resolveLayeredBranding(
      [
        { origem: "organizacao", logoUrl: light },
        { origem: "banco", logoUrl: "/outra.png", logoDarkUrl: darkLocal },
      ],
      PRODUCT_SCALE,
    );
    expect(m.logoUrl).toBe(light);
    expect(m.logoDarkUrl).toBeUndefined();
  });
  it("allows you to replace only dark art", () => {
    const m = resolveLayeredBranding(
      [
        { origem: "organizacao", logoDarkUrl: darkLocal },
        { origem: "banco", logoUrl: light },
      ],
      PRODUCT_SCALE,
    );
    expect(m.logoUrl).toBe(light);
    expect(m.logoDarkUrl).toBe(darkLocal);
    expect(m.origens.logoDarkUrl).toBe("organizacao");
  });
  it("no dark art keeps default logo protected", () => {
    field();
    expect(image("escuro").src).toBe(light);
    expect(image("escuro").parentElement!.className).toContain("bg-white");
  });
  it("dark art preserves transparency and does not alter the light preview", () => {
    field(darkLocal);
    expect(image("claro").src).toBe(light);
    expect(image("escuro").src).toBe(darkLocal);
    expect(image("escuro").parentElement!.className).not.toContain("bg-white");
  });
  it("dark upload appears even if refresh does not arrive; remove restores default", async () => {
    const fetchMock = vi
      .fn()
      .mockResolvedValueOnce({ ok: true, json: async () => ({ data: { logo_url: darkLocal } }) })
      .mockResolvedValueOnce({ ok: true, json: async () => ({ data: { logo_url: null } }) });
    vi.stubGlobal("fetch", fetchMock);
    field();
    fireEvent.change(screen.getByLabelText("Logo for dark theme (optional)"), {
      target: { files: [new File(["png"], "logo.png", { type: "image/png" })] },
    });
    await waitFor(() => expect(image("escuro").src).toBe(darkLocal));
    const form = fetchMock.mock.calls[0]![1].body as FormData;
    expect(form.get("tema")).toBe("escuro");
    expect(form.get("escopo")).toBe("organizacao");
    expect(image("claro").src).toBe(light);
    fireEvent.click(screen.getByText("Remove dark logo"));
    await waitFor(() => expect(image("escuro").src).toBe(light));
    expect(fetchMock.mock.calls[1]![0]).toContain("tema=escuro");
    expect(image("escuro").parentElement!.className).toContain("bg-white");
  });
});
