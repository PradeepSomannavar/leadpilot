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

/** Consumidor sem Provider próprio, como o `TenantBadge`. */
function UsaTooltipSemProviderProprio() {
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
    "provê o TooltipProvider aos filhos com %s — tela nova nasce funcionando",
    (_rotulo, userEmail) => {
      expect(() =>
        render(
          <ThemeProvider>
            <AdminShell userEmail={userEmail}>
              <UsaTooltipSemProviderProprio />
            </AdminShell>
          </ThemeProvider>,
        ),
      ).not.toThrow();

      expect(screen.getByRole("button", { name: "gatilho" })).toBeInTheDocument();
    },
  );

  it("o mesmo filho SEM a casca lança — prova que a guarda vem do AdminShell", () => {
    expect(() => render(<UsaTooltipSemProviderProprio />)).toThrow(
      /must be used within `TooltipProvider`/,
    );
  });
});
