import { act, render } from "@testing-library/react";
import { afterEach, beforeEach, describe, expect, it, vi } from "vitest";

import { RolagemDeChegada } from "./rolagem-de-chegada";

const scroll = vi.fn();

beforeEach(() => {
  scroll.mockReset();
  window.HTMLElement.prototype.scrollIntoView = scroll;
  window.matchMedia = vi.fn().mockReturnValue({ matches: false }) as unknown as typeof window.matchMedia;
  Object.defineProperty(window, "scrollY", { value: 0, configurable: true });
});
afterEach(() => {
  document.body.innerHTML = "";
});

function target(id: string) {
  const el = document.createElement("button");
  el.id = id;
  document.body.appendChild(el);
  return el;
}

describe("Arrival scrolling", () => {
  it("Waits for the upper read to finish before scrolling", () => {
    target("cases_enabled");
    const onFinish = vi.fn();
    const { rerender } = render(
      <RolagemDeChegada ancora="cases_enabled" scrollY={0} esperando aoTerminar={onFinish} />,
    );
    expect(scroll).not.toHaveBeenCalled();
    rerender(<RolagemDeChegada ancora="cases_enabled" scrollY={0} esperando={false} aoTerminar={onFinish} />);
    expect(scroll).toHaveBeenCalledTimes(1);
    expect(scroll).toHaveBeenCalledWith({ behavior: "smooth", block: "start" });
    expect(onFinish).toHaveBeenCalledTimes(1);
  });

  it("Waits for the target to appear in DOM", async () => {
    const onFinishLocal = vi.fn();
    render(<RolagemDeChegada ancora="cases_enabled" scrollY={0} esperando={false} aoTerminar={onFinishLocal} />);
    expect(scroll).not.toHaveBeenCalled();
    await act(async () => {
      target("cases_enabled");
      await Promise.resolve();
    });
    expect(scroll).toHaveBeenCalledTimes(1);
    expect(onFinishLocal).toHaveBeenCalledTimes(1);
  });

  it("Does not override user scrolling during loading but leaves the scene", () => {
    target("cases_enabled");
    Object.defineProperty(window, "scrollY", { value: 300, configurable: true });
    const onFinishLocal2 = vi.fn();
    render(<RolagemDeChegada ancora="cases_enabled" scrollY={0} esperando={false} aoTerminar={onFinishLocal2} />);
    expect(scroll).not.toHaveBeenCalled();
    expect(onFinishLocal2).toHaveBeenCalledTimes(1);
  });

  it("Respects reduced motion", () => {
    target("cases_enabled");
    window.matchMedia = vi.fn().mockReturnValue({ matches: true }) as unknown as typeof window.matchMedia;
    render(<RolagemDeChegada ancora="cases_enabled" scrollY={0} esperando={false} aoTerminar={vi.fn()} />);
    expect(scroll).toHaveBeenCalledWith({ behavior: "auto", block: "start" });
  });
});
