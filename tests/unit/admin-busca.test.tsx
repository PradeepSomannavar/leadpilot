import { afterEach, describe, expect, it, vi } from "vitest";
import { cleanup, render, screen } from "@testing-library/react";
import userEvent from "@testing-library/user-event";

import { AdminCommandPalette } from "@/components/admin/AdminCommandPalette";
import { BuscaDoAdmin } from "@/components/admin/BuscaDoAdmin";
import { AdminShell } from "@/components/admin/AdminShell";
import { destinosDoAdmin } from "@/lib/admin/navegacao";
import { ThemeProvider } from "@/lib/theme";

const push = vi.fn();
vi.mock("next/navigation", () => ({
  useRouter: () => ({ push }),
  usePathname: () => "/admin/inbox",
}));



window.matchMedia = vi.fn().mockImplementation((query: string) => ({
  matches: false,
  media: query,
  addEventListener: vi.fn(),
  removeEventListener: vi.fn(),
})) as unknown as typeof window.matchMedia;

afterEach(() => {
  cleanup();
  push.mockClear();
});

function open(modulesLinked: readonly ("cobranca")[] = []) {
  return render(
    <AdminCommandPalette open onOpenChange={() => {}} modulosLigados={modulesLinked} />,
  );
}

describe("admin panel search", () => {
  it("without typing anything, shows the entire catalog (the menu screens)", () => {
    open();
    expect(screen.getAllByRole("option").length).toBe(destinosDoAdmin([]).length);
    expect(screen.getByRole("option", { name: /Dashboard/ })).toBeTruthy();
    expect(screen.getByRole("option", { name: /Modules/ })).toBeTruthy();
  });

  it("finds by intention: 'smtp' leads to Email", async () => {
    const user = userEvent.setup();
    open();
    await user.type(screen.getByRole("combobox"), "smtp");
    expect(screen.getByRole("option", { name: /Email/ })).toBeTruthy();
  });

  it("ignore accent, because no one types accent in a hurry", async () => {
    const user = userEvent.setup();
    open();
    await user.type(screen.getByRole("combobox"), "modulos");
    expect(screen.getByRole("option", { name: /Modules/ })).toBeTruthy();
  });

  it("think by the name that the person knows, not by the internal label", async () => {
    const user = userEvent.setup();
    open();
    await user.type(screen.getByRole("combobox"), "chave");
    expect(screen.getByRole("option", { name: /Credentials/ })).toBeTruthy();
  });

  it("find tenant by screen name", async () => {
    const user = userEvent.setup();
    open();
    await user.type(screen.getByRole("combobox"), "tenant");
    expect(screen.getByRole("option", { name: /Tenants/ })).toBeTruthy();
  });

  it("does not show Charge with the module turned off", async () => {
    const user = userEvent.setup();
    open();
    await user.type(screen.getByRole("combobox"), "cobranca");
    expect(screen.queryByRole("option", { name: /Billing/ })).toBeNull();
  });

  it("shows Billing with the module connected", async () => {
    const user = userEvent.setup();
    open(["cobranca"]);
    await user.type(screen.getByRole("combobox"), "cobranca");
    expect(screen.getByRole("option", { name: /Billing/ })).toBeTruthy();
  });

  it("Enter navigates to the highlighted destination", async () => {
    const user = userEvent.setup();
    open();
    await user.type(screen.getByRole("combobox"), "credenciais");
    await user.keyboard("{Enter}");
    expect(push).toHaveBeenCalledWith("/admin/configuracao");
  });

  it("say when you didn't find it, instead of disappearing without explanation", async () => {
    const user = userEvent.setup();
    open();
    await user.type(screen.getByRole("combobox"), "zzzzzz");
    expect(screen.queryAllByRole("option")).toHaveLength(0);
    expect(screen.getByText(/Nothing found/i)).toBeTruthy();
  });

  it("the trigger announces the accessible name even with the label hidden on the cell phone", () => {
    render(<BuscaDoAdmin />);
    expect(
      screen.getByRole("button", { name: /Search installation screens/i }),
    ).toBeTruthy();
  });
});

describe("panel shell mount search", () => {
  it("the search button exists in the bar at the top of the panel", () => {
    render(
      <ThemeProvider>
        <AdminShell userEmail="dono@exemplo.com">
          <p>conteúdo</p>
        </AdminShell>
      </ThemeProvider>,
    );
    expect(screen.getByRole("button", { name: /Search installation screens/i })).toBeTruthy();
  });
});
