import { render, screen } from "@testing-library/react";
import { describe, expect, it, vi } from "vitest";

const PEDIDO = "aaaaaaaa-0000-4000-8000-000000000001";

vi.mock("@/hooks/useLgpdRequests", () => ({
  useLgpdRequests: () => ({
    isLoading: false,
    isError: false,
    isFetching: false,
    refetch: vi.fn(),
    data: {
      data: [
        {
          id: "aaaaaaaa-0000-4000-8000-000000000001",
          organization_id: "o",
          request_type: "data_request",
          source: "manual",
          contact_id: null,
          external_customer_id: null,
          status: "received",
          attempts: 0,
          received_at: new Date().toISOString(),
          due_at: null,
          completed_at: null,
          emergency: false,
          scope: "contact",
          error_message: null,
          sla_bucket: "ok",
        },
      ],
      meta: { total: 1, page: 1, limit: 25, has_more: false },
    },
  }),
}));

import { RequestsTable } from "./RequestsTable";

describe("RequestsTable: where Ver leads", () => {
  it("by default, opens the detail under /app", () => {
    render(<RequestsTable />);
    expect(screen.getByRole("link", { name: "View" })).toHaveAttribute("href", `/app/lgpd/requests/${PEDIDO}`);
  });

  it("in the suspension hub, opens inside that hub because the /app layout would send the person back there", () => {
    render(<RequestsTable baseDoPedido="/account-suspended?pedido=" />);
    expect(screen.getByRole("link", { name: "View" })).toHaveAttribute("href", `/account-suspended?pedido=${PEDIDO}`);
  });
});

describe("RequestsTable: Ver on mobile", () => {
  it("below md, uses 44×44px; from md upward, keeps the previous height: 28px between md and lg and 32px from lg upward (size's lg:h-8 wins)", () => {
    render(<RequestsTable />);
    const ver = screen.getByRole("link", { name: "View" });
    // `h-7` sem prefixo derrubava o `h-11` do size="sm" no tailwind-merge.
    expect(ver.className.split(/\s+/)).not.toContain("h-7");
    expect(ver).toHaveClass("h-11", "md:h-7", "max-md:min-w-11");
    expect(document.querySelector("thead")).toHaveClass("max-md:hidden");
  });
});
