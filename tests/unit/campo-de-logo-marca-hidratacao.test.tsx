import { render } from "@testing-library/react";
import { describe, expect, it, vi } from "vitest";

vi.mock("next/navigation", () => ({ useRouter: () => ({ refresh: vi.fn() }) }));
vi.mock("sonner", () => ({ toast: { success: vi.fn(), error: vi.fn(), info: vi.fn() } }));

import { CampoDeLogo } from "@/components/branding/CampoDeLogo";

describe("the logo field announces that it has hydrated", () => {
  it("After assembling, the wrapper has data-hydrated", () => {
    render(
      <CampoDeLogo
        escopo="instalacao"
        logoDaCamada={{ url: null }}
        logoHerdado={null}
        origemDoHerdado="do sistema"
        nomeEmVigor="DeskcommCRM"
      />,
    );
    const field = document.querySelector("[data-campo-de-logo='instalacao']");
    expect(field, "o wrapper com data-campo-de-logo é a âncora do e2e").not.toBeNull();
    expect(
      field!.hasAttribute("data-hidratado"),
      "o e2e espera [data-hidratado] antes de setInputFiles — sem ele, volta a instabilidade",
    ).toBe(true);
  });

  it("the file input continues with the id that e2e uses", () => {
    render(
      <CampoDeLogo
        escopo="organizacao"
        logoDaCamada={{ url: null }}
        logoHerdado={null}
        origemDoHerdado="from the installation"
        nomeEmVigor="Business"
      />,
    );
    expect(document.querySelector("#logo-organizacao")).not.toBeNull();
  });
});
