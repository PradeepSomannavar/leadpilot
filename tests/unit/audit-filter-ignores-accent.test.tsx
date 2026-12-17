import { cleanup, fireEvent, render, screen } from "@testing-library/react";
import { afterEach, describe, expect, it, vi } from "vitest";

vi.mock("@/hooks/i18n/useT", () => ({ useT: () => (key: string) => key }));

import { AuditFiltersAdmin } from "@/components/admin/audit/AuditFiltersAdmin";

const COMPANIES = [
  { id: "t1", slug: "empresa-1", display_name: "Exclusão Fiscal" },
  { id: "t2", slug: "empresa-2", display_name: "Clínica São João" },
];

function build() {
  render(<AuditFiltersAdmin filters={{}} onChange={vi.fn()} tenants={COMPANIES} />);
}

async function search(term: string) {
  fireEvent.click(screen.getByRole("button", { name: "Tenants" }));
  const field = await screen.findByPlaceholderText("Search...");
  fireEvent.change(field, { target: { value: term } });
  return field;
}

afterEach(cleanup);

describe('Audit: "exclusion" finds the "Exclusion" option', () => {
  it("without an accent, the accented company continues to be suggested — and only it", async () => {
    build();
    await search("exclusao");
    expect(screen.getByRole("button", { name: "Exclusão Fiscal (empresa-1)" })).toBeTruthy();
    expect(screen.queryByRole("button", { name: /Clínica São João/ })).toBeNull();
  });

  it("term that does not exist continues to return no results", async () => {
    build();
    await search("financeiro");
    expect(screen.getByText("No results")).toBeTruthy();
    expect(screen.queryByRole("button", { name: /Exclusão Fiscal/ })).toBeNull();
  });
});
