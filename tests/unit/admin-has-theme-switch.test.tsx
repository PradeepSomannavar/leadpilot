import { afterEach, describe, expect, it, vi } from "vitest";
import { cleanup, render, screen } from "@testing-library/react";
import userEvent from "@testing-library/user-event";

import { PlatformModeBanner } from "@/components/admin/PlatformModeBanner";
import { ThemeProvider } from "@/lib/theme";



window.matchMedia = vi.fn().mockImplementation((query: string) => ({
  matches: false,
  media: query,
  addEventListener: vi.fn(),
  removeEventListener: vi.fn(),
})) as unknown as typeof window.matchMedia;

afterEach(() => {
  cleanup();
  try {
    window.localStorage.clear();
  } catch {
    // localStorage unavailable in the environment — the provider already degrades on its own.
  }
});

const tarja = () =>
  render(
    <ThemeProvider>
      <PlatformModeBanner />
    </ThemeProvider>,
  );

describe("Admin Platform — theme change", () => {
  it("the Platform Mode stripe offers theme control", () => {
    tarja();
    expect(screen.getByRole("button", { name: /^Theme:/i })).toBeInTheDocument();
  });

  it("the control actually CYCLES — it’s not a decorative button", async () => {


    const user = userEvent.setup();
    tarja();

    const button = screen.getByRole("button", { name: /^Theme:/i });
    const before = button.getAttribute("aria-label");

    await user.click(button);

    const after = screen
      .getByRole("button", { name: /^Theme:/i })
      .getAttribute("aria-label");
    expect(after).not.toBe(before);
  });
});
