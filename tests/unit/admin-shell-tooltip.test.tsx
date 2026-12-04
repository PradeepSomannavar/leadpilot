import { afterEach, describe, expect, it, vi } from "vitest";
import { cleanup, render, screen } from "@testing-library/react";

import { AdminShell } from "@/components/admin/AdminShell";
import { ThemeProvider } from "@/lib/theme";
import { Tooltip, TooltipContent, TooltipTrigger } from "@/components/ui/tooltip";

vi.mock("next/navigation", () => ({
  usePathname: () => "/admin/inbox",
}));

window.matchMedia = vi.fn().mockImplementation((query: string) => ({
  matches: false,
  media: query,
  addEventListener: vi.fn(),
  removeEventListener: vi.fn(),
})) as unknown as typeof window.matchMedia;


function UsesTooltipWithoutProviderOwn() {
  return (
    <Tooltip>
      <TooltipTrigger asChild>
        <button type="button">gatilho</button>
      </TooltipTrigger>
      <TooltipContent>dica</TooltipContent>
    </Tooltip>
  );
}

afterEach(cleanup);

describe("AdminShell", () => {
  it.each([
    ["e-mail preenchido", "dono@exemplo.com"],
    ["e-mail vazio, como em user.email ?? ''", ""],
  ])(
    "provides the TooltipProvider to children with %s — new screen is born working",
    (label, userEmail) => {
      expect(() =>
        render(
          <ThemeProvider>
            <AdminShell userEmail={userEmail}>
              <UsesTooltipWithoutProviderOwn />
            </AdminShell>
          </ThemeProvider>,
        ),
      ).not.toThrow();

      expect(screen.getByRole("button", { name: "gatilho" })).toBeInTheDocument();
    },
  );

  it("the same child WITHOUT the spear shell — proves that the guard comes from the AdminShell", () => {
    expect(() => render(<UsesTooltipWithoutProviderOwn />)).toThrow(
      /must be used within `TooltipProvider`/,
    );
  });
});
