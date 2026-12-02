import { render, screen } from "@testing-library/react";
import { describe, expect, it, vi } from "vitest";

import { INTERFACE_COMPLETA } from "@/lib/navigation/interface";

import { InterfaceEditor } from "./InterfaceEditor";

describe("InterfaceEditor: mobile touch targets", () => {
  it("Selector, summary and every selectable area have 44px below md", () => {
    render(<InterfaceEditor value={INTERFACE_COMPLETA} onChange={vi.fn()} role="manager" />);
    expect(screen.getByLabelText("Interface profile")).toHaveClass("max-md:min-h-11");
    expect(screen.getByText("Customize visible areas").closest("summary")).toHaveClass("max-md:py-3");
    const boxes = screen.getAllByRole("checkbox");
    expect(boxes.length).toBeGreaterThan(0);
    for (const box of boxes) {
      expect(box.closest("label")).toHaveClass("max-md:min-h-11", "max-md:items-center");
      expect(box.className.split(/\s+/)).toEqual(["md:mt-1"]);
    }
  });
});
