import { afterEach, beforeEach, describe, expect, it, vi } from "vitest";
import { cleanup, render, screen } from "@testing-library/react";
import userEvent from "@testing-library/user-event";
import { SeletorDeCorDaEtiqueta } from "./SeletorDeCorDaEtiqueta";

let roleLocal = "manager";

vi.mock("@/hooks/auth/AuthProvider", () => ({
  useAuth: () => ({ activeOrg: { role: roleLocal } }),
}));
vi.mock("sonner", () => ({
  toast: Object.assign(vi.fn(), { success: vi.fn(), error: vi.fn() }),
}));

describe("Tag color selector (#2718)", () => {
  beforeEach(() => {
    roleLocal = "manager";
  });
  afterEach(() => cleanup());

  it("Does not exist for roles below manager because writing would be rejected", () => {
    roleLocal = "agent";
    render(<SeletorDeCorDaEtiqueta cor={null} onChange={vi.fn()} />);
    expect(
      screen.queryByRole("button", { name: "Tag color" }),
    ).not.toBeInTheDocument();
  });

  it("manager opens the palette and chooses a tone by NAME, receiving its hex", async () => {
    const user = userEvent.setup();
    const onChange = vi.fn();
    render(<SeletorDeCorDaEtiqueta cor={null} onChange={onChange} />);
    await user.click(screen.getByRole("button", { name: "Tag color" }));
    expect(screen.getByRole("button", { name: "Yellow" })).toBeInTheDocument();
    expect(screen.getByRole("button", { name: "Amber" })).toBeInTheDocument();
    await user.click(screen.getByRole("button", { name: "Purple" }));
    expect(onChange).toHaveBeenCalledWith("#ab4aba");
  });

  it("The no-color option returns null", async () => {
    const user = userEvent.setup();
    const onChange = vi.fn();
    render(<SeletorDeCorDaEtiqueta cor="#ab4aba" onChange={onChange} />);
    await user.click(screen.getByRole("button", { name: "Tag color" }));
    await user.click(screen.getByRole("button", { name: "No color" }));
    expect(onChange).toHaveBeenCalledWith(null);
  });
});
