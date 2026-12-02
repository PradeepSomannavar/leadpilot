import { render, screen } from "@testing-library/react";
import userEvent from "@testing-library/user-event";
import { beforeEach, describe, expect, it, vi } from "vitest";

const h = vi.hoisted(() => ({ salvar: vi.fn() }));
vi.mock("@/app/actions/settings/updateModuloDaInstalacao", () => ({ updateModuloDaInstalacao: h.salvar }));
vi.mock("@/app/actions/settings/updateComportamento", () => ({ updateComportamento: vi.fn() }));

import { FormularioDeModulos } from "@/app/admin/(protected)/sistema/_form";

const NAME = "Billing your customers";

beforeEach(() => {
  vi.clearAllMocks();
  h.salvar.mockResolvedValue({ ok: true });
});

describe("/admin/system — the charging switch", () => {
  it("not yet on and off: no line; the other modules follow", () => {
    render(<FormularioDeModulos ligados={[]} escondidos={["cobranca"]} suspensasPorCobranca={0} />);
    expect(screen.queryByRole("switch", { name: NAME })).toBeNull();
    expect(screen.getByRole("switch", { name: "External database" })).toBeTruthy();
  });

  it("on: the line appears, notifies how many will be released, and turning it off calls the action", async () => {
    render(<FormularioDeModulos ligados={["cobranca"]} escondidos={[]} suspensasPorCobranca={2} />);
    const key = screen.getByRole("switch", { name: NAME });
    expect(key.getAttribute("aria-checked")).toBe("true");
    expect(screen.getByText(/will be released when turning off/).textContent).toContain("2");
    await userEvent.setup().click(key);
    expect(h.salvar).toHaveBeenCalledWith({ modulo: "cobranca", ligado: false });
  });

  it("on and not suspended: no warning", () => {
    render(<FormularioDeModulos ligados={["cobranca"]} escondidos={[]} suspensasPorCobranca={0} />);
    expect(screen.queryByText(/will be released when turning off/)).toBeNull();
  });

  it("count that failed does not become zero: the warning says that it could not be counted", () => {
    render(<FormularioDeModulos ligados={["cobranca"]} escondidos={[]} suspensasPorCobranca={null} />);
    expect(screen.getByText(/couldn't count the companies/)).toBeTruthy();
  });

  it("release that failed: the switch comes back on and the phrase says that nothing has changed and what to do", async () => {
    h.salvar.mockResolvedValue({ ok: false, error: "liberacao_falhou" });
    render(<FormularioDeModulos ligados={["cobranca"]} escondidos={[]} suspensasPorCobranca={2} />);
    const key = screen.getByRole("switch", { name: NAME });
    await userEvent.setup().click(key);
    expect(await screen.findByText(/nothing was changed/)).toBeTruthy();
    expect(key.getAttribute("aria-checked")).toBe("true");
  });
});
