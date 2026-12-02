import { render, screen, within } from "@testing-library/react";
import { describe, expect, it, vi } from "vitest";

vi.mock("@/hooks/i18n/useT", () => ({ useT: () => (s: string) => s }));
vi.mock("@/components/shell/CommandPalette", () => ({ CommandPalette: () => null }));

import { SearchTrigger } from "./SearchTrigger";

describe("Top search icon", () => {
  it("The label remains in the accessibility tree below md", () => {
    render(<SearchTrigger />);
    const button = screen.getByRole("button", { name: /Search\.\.\./ });
    const label = within(button).getByText("Search...");
    const c = (label.getAttribute("class") ?? "").split(/\s+/);
    expect(c).toContain("max-md:sr-only");
    expect(c).not.toContain("hidden");
  });
});
