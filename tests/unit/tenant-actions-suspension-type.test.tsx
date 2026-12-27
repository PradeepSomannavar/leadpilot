import { cleanup, render, screen } from "@testing-library/react";
import { afterEach, describe, expect, it, vi } from "vitest";

vi.mock("@/components/admin/tenants/SuspendDialog", () => ({ SuspendDialog: () => null }));
vi.mock("@/components/admin/tenants/ReactivateDialog", () => ({ ReactivateDialog: () => null }));
vi.mock("@/components/admin/tenants/DeleteTenantDialog", () => ({ DeleteTenantDialog: () => null }));
vi.mock("@/components/admin/tenants/EditTenantDialog", () => ({ EditTenantDialog: () => null }));
vi.mock("@/components/admin/ImpersonateButton", () => ({ ImpersonateButton: () => null }));

import { TenantActions } from "@/components/admin/tenants/TenantActions";
import type { TenantCounts, TenantOrganization } from "@/hooks/useTenantDetail";



function org(status: TenantOrganization["status"], suspended_kind?: TenantOrganization["suspended_kind"]): TenantOrganization {
  return {
    id: "bbbbbbbb-0000-4000-8000-000000000001", slug: "b", display_name: "B", legal_name: null, cnpj: null,
    status, onboarded_at: null, suspended_at: null, suspended_kind, created_at: "2026-01-01T12:00:00.000Z",
    settings: null, country: null, timezone: null, locale: null, currency: null, media_retention_days: null,
    media_retention_enforced: true,
    dpo_email: null, privacy_policy_url: null,
  };
}
const COUNTS = {} as TenantCounts;
afterEach(cleanup);

describe("TenantActions — Suspension type decides exit", () => {
  it("⭐ suspended due to charges: says the type, hides 'Reactivate tenant' and points to the Charge card", () => {
    render(<TenantActions organization={org("suspended", "cobranca")} counts={COUNTS} />);
    expect(screen.getByTestId("tipo-da-suspensao").textContent).toBe("Suspended for non-payment");
    expect(screen.queryByRole("button", { name: "Reactivate tenant" })).toBeNull();
    expect(screen.getByText("To reactivate, use the Billing card: Give extension or Make exempt.")).toBeTruthy();
  });

  it("administrative suspension: says the type and keeps 'Reactivate tenant'", () => {
    render(<TenantActions organization={org("suspended", "administrativa")} counts={COUNTS} />);
    expect(screen.getByTestId("tipo-da-suspensao").textContent).toBe("Administrative suspension");
    expect(screen.getByRole("button", { name: "Reactivate tenant" })).toBeTruthy();
  });

  it("active: no type, and 'Suspend tenant' present", () => {
    render(<TenantActions organization={org("active")} counts={COUNTS} />);
    expect(screen.queryByTestId("tipo-da-suspensao")).toBeNull();
    expect(screen.getByRole("button", { name: "Suspend tenant" })).toBeTruthy();
  });
});
