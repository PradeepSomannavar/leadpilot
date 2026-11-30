import { cleanup, fireEvent, render, screen, waitFor } from "@testing-library/react";
import { afterEach, beforeEach, describe, expect, it, vi } from "vitest";

const deps = vi.hoisted(() => ({
  definir: vi.fn(),
  refresh: vi.fn(),
  success: vi.fn(),
  error: vi.fn(),
}));

vi.mock("@/app/actions/settings/definirOrigemPorHorario", () => ({
  definirOrigemPorHorario: deps.definir,
}));
vi.mock("next/navigation", () => ({ useRouter: () => ({ refresh: deps.refresh }) }));
vi.mock("sonner", () => ({ toast: { success: deps.success, error: deps.error } }));

import { OrigemPorHorario } from "./_origemPorHorario";

const ROTULO = "Infer the website origin from the click time";

beforeEach(() => {
  vi.clearAllMocks();
  deps.definir.mockResolvedValue({ ok: true });
});
afterEach(cleanup);

describe("time-based source switch on the Conversões screen (doc 259)", () => {

  it("starts disabled and sends the administrator's decision", async () => {
    render(<OrigemPorHorario ligada={false} idioma="en" />);
    const chave = screen.getByRole("switch", { name: ROTULO });
    expect(chave.getAttribute("aria-checked")).toBe("false");
    fireEvent.click(chave);
    await waitFor(() => expect(deps.definir).toHaveBeenCalledWith(true));
    await waitFor(() => expect(deps.refresh).toHaveBeenCalledOnce());
    expect(chave.getAttribute("aria-checked")).toBe("true");
  });

  it("reverts the switch if saving fails", async () => {
    deps.definir.mockResolvedValue({ ok: false, error: "erro_ao_gravar" });
    render(<OrigemPorHorario ligada={false} idioma="en" />);
    const chave = screen.getByRole("switch", { name: ROTULO });
    fireEvent.click(chave);
    await waitFor(() => expect(deps.error).toHaveBeenCalledOnce());
    expect(chave.getAttribute("aria-checked")).toBe("false");
  });
});
