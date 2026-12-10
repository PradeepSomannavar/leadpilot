import { render, screen } from "@testing-library/react";
import { describe, expect, it, vi } from "vitest";

vi.mock("@/hooks/auth/AuthProvider", () => ({
  useUser: () => ({
    organizations: [
      { organization_id: "a", organization_name: "Studio Mariana Castro" },
      { organization_id: "b", organization_name: "Other" },
    ],
    is_platform_admin: false,
    support: null,
  }),
  useActiveOrg: () => ({ orgId: "a", name: "Studio Mariana Castro" }),
}));
vi.mock("./OrganizationTransitionProvider", () => ({
  useOrganizationTransition: () => ({ begin: vi.fn(), cancel: vi.fn() }),
}));
vi.mock("@/app/actions/shell/setActiveOrg", () => ({ setActiveOrg: vi.fn() }));
vi.mock("@/hooks/i18n/useT", () => ({ useT: () => (s: string) => s }));

import { TenantSwitcher } from "./TenantSwitcher";

describe("Mobile organization selector", () => {
  it("The name is hidden below md and the icon remains clickable", () => {
    render(<TenantSwitcher />);
    const button = screen.getByTestId("tenant-switcher");

    const nameLocal = button.querySelector("span");
    expect(nameLocal?.textContent).toBe("Studio Mariana Castro");
    expect(nameLocal?.className).toContain("hidden");
    expect(nameLocal?.className).toContain("md:inline");
  });

  it("The name is NOT lost to screen reader users", () => {
    render(<TenantSwitcher />);
    expect(screen.getByTestId("tenant-switcher").getAttribute("aria-label")).toContain(
      "Studio Mariana Castro",
    );
  });

  it("Desktop is unchanged: the name stays written", () => {
    render(<TenantSwitcher />);
    const nameLocal2 = screen.getByTestId("tenant-switcher").querySelector("span");
    expect(nameLocal2?.className).toMatch(/md:inline/);
    expect(nameLocal2?.className).toContain("truncate");
  });
});
