import { cleanup, fireEvent, render, screen, waitFor } from "@testing-library/react";
import { afterEach, beforeEach, describe, expect, it, vi } from "vitest";

const deps = vi.hoisted(() => ({
  definir: vi.fn(),
  refresh: vi.fn(),
  success: vi.fn(),
  error: vi.fn(),
}));

vi.mock("@/app/actions/settings/definirVendaPeloCanal", () => ({
  definirVendaPeloCanal: deps.definir,
}));
vi.mock("next/navigation", () => ({ useRouter: () => ({ refresh: deps.refresh }) }));
vi.mock("sonner", () => ({ toast: { success: deps.success, error: deps.error } }));

import { VendaPeloCanal } from "./_vendaPeloCanal";

const ROTULO = "Send sales through the conversation channel";

beforeEach(() => {
  vi.clearAllMocks();
  deps.definir.mockResolvedValue({ ok: true });
});
afterEach(cleanup);

describe("channel-based sale switch on the Conversões screen (#4552)", () => {
  it("with a channel that sends sales, offers the switch and saves the decision", async () => {
    render(<VendaPeloCanal ligada={false} idioma="en" temCanalQueEnvia />);
    const chave = screen.getByRole("switch", { name: ROTULO });
    fireEvent.click(chave);
    await waitFor(() => expect(deps.definir).toHaveBeenCalledWith(true));
    expect(screen.queryByText(/Unavailable/)).toBeNull();
  });

  it("without a channel that sends sales and with the switch disabled, hides the switch and points to the direct connection", () => {
    render(<VendaPeloCanal ligada={false} idioma="en" temCanalQueEnvia={false} />);
    expect(screen.queryByRole("switch")).toBeNull();
    expect(screen.getByText(/Unavailable: no channel in this organization can send the sale\. This send only exists for WhatsApp connected through a brokered provider\. With the number via QR code or the direct official API, the sale goes out through the direct Meta connection \(dataset and token\), just above\./)).toBeTruthy();
    expect(screen.getByText(/With the number via QR code or the direct official API, the sale goes out through the direct Meta connection \(dataset and token\), just above\./)).toBeTruthy();
  });

  it("without a channel that sends sales but with the switch already enabled, keeps it available to disable and warns", async () => {
    render(<VendaPeloCanal ligada idioma="en" temCanalQueEnvia={false} />);
    const chave = screen.getByRole("switch", { name: ROTULO });
    expect(chave.getAttribute("aria-checked")).toBe("true");
    expect(screen.getByRole("status").textContent).toMatch(/No channel in this organization can send the sale from here, so nothing goes out while this is on\./);
    fireEvent.click(chave);
    await waitFor(() => expect(deps.definir).toHaveBeenCalledWith(false));
  });


  it("without channel information, the switch stays visible", () => {
    render(<VendaPeloCanal ligada={false} idioma="en" />);
    expect(screen.getByRole("switch", { name: ROTULO })).toBeTruthy();
  });
});
