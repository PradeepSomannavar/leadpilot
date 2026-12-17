import { render, screen } from "@testing-library/react";
import userEvent from "@testing-library/user-event";
import { describe, expect, it, vi } from "vitest";

import { FollowupWindowEditor } from "./FollowupWindowEditor";

const WINDOW = { start: "09:00", end: "18:00", weekdays: [1, 2, 3, 4, 5] };

function renderEditor(onChange = vi.fn()) {
  render(<FollowupWindowEditor value={WINDOW} onChange={onChange} />);
  return onChange;
}

/** The seven day chips, in the order they appear. */
function days(): HTMLElement[] {
  return ["Sun", "Mon", "Tue", "Wed", "Thu", "Fri", "Sat"].map((label) =>
    screen.getByRole("button", { name: label }),
  );
}

describe("#3923 — day touch targets", () => {
  it("⭐ each day has a 44px minimum on mobile and returns to a compact chip on desktop", () => {
    renderEditor();

    for (const day of days()) {
      const classes = day.className.split(/\s+/);
      expect(classes, day.textContent ?? "").toContain("min-h-11");
      expect(classes, day.textContent ?? "").toContain("lg:min-h-0");
    }
  });

  it("the active day remains explicitly labeled for readers", () => {
    renderEditor();

// `aria-pressed` is what the screen reader announces; styling alone does not count.
    expect(screen.getByRole("button", { name: "Mon" }).getAttribute("aria-pressed")).toBe("true");
    expect(screen.getByRole("button", { name: "Sun" }).getAttribute("aria-pressed")).toBe("false");
  });

  it("CONTROL: tapping the day still toggles it — the new target did not change behavior", async () => {
    const onChange = renderEditor();

    await userEvent.click(screen.getByRole("button", { name: "Sun" }));

    expect(onChange).toHaveBeenCalledWith({ ...WINDOW, weekdays: [0, 1, 2, 3, 4, 5] });
  });
});
