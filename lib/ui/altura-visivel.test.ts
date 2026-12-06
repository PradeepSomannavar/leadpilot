import { act, renderHook } from "@testing-library/react";
import { afterEach, beforeEach, describe, expect, it, vi } from "vitest";

import { useVisibleHeight } from "./altura-visivel";

class ViewportFake extends EventTarget {
  height = 844;
  width = 390;
  offsetTop = 0;
  scale = 1;
  mudar(partial: Partial<Pick<ViewportFake, "height" | "width" | "offsetTop" | "scale">>) {
    Object.assign(this, partial);
    this.dispatchEvent(new Event("resize"));
  }
}

let vv: ViewportFake;
let coarse = true;
let widthOfLayout = 390;

beforeEach(() => {
  vv = new ViewportFake();
  coarse = true;
  widthOfLayout = 390;
  vi.spyOn(document.documentElement, "clientWidth", "get").mockImplementation(() => widthOfLayout);
  vi.stubGlobal("visualViewport", vv);
  vi.stubGlobal(
    "matchMedia",
    (q: string) => ({ matches: q === "(pointer: coarse)" && coarse, media: q }) as MediaQueryList,
  );
});

afterEach(() => {
  vi.unstubAllGlobals();
  vi.restoreAllMocks();
});

function mount(active = true) {
  const el = document.createElement("div");
  const ref = { current: el };
  const hook = renderHook(({ a }) => useVisibleHeight(ref, a), { initialProps: { a: active } });
  return { el, hook };
}

describe("Visible height hook", () => {
  it("844 → 500 opens keyboard; returning to 844 closes", () => {
    const { el, hook } = mount();
    expect(hook.result.current).toBe(false);
    expect(el.style.getPropertyValue("--vv-altura")).toBe("844px");

    act(() => vv.mudar({ height: 500, offsetTop: 120 }));
    expect(hook.result.current).toBe(true);
    expect(el.style.getPropertyValue("--vv-altura")).toBe("500px");
    expect(el.style.getPropertyValue("--vv-topo")).toBe("120px");

    act(() => vv.mudar({ height: 844, offsetTop: 0 }));
    expect(hook.result.current).toBe(false);
  });

  it("Rotation resets maximum height so landscape is not keyboard", () => {
    const { hook } = mount();
    widthOfLayout = 844;
    act(() => vv.mudar({ width: 844, height: 390 }));
    expect(hook.result.current).toBe(false);
  });

  it("Zoom 1.15 without keyboard is not keyboard", () => {
    const { hook } = mount();
    act(() => vv.mudar({ scale: 1.15, width: 390 / 1.15, height: 844 / 1.15 }));
    expect(hook.result.current).toBe(false);
  });

  it("Pinch zoom 1.5 without keyboard is not keyboard despite CSS height 563 versus screen 844", () => {
    const { hook } = mount();
    act(() => vv.mudar({ scale: 1.5, width: 390 / 1.5, height: 844 / 1.5 }));
    expect(hook.result.current).toBe(false);
  });

  it("Zoom 1.15 WITH keyboard is open keyboard for iPhone 14px field focus", () => {
    const { hook } = mount();
    act(() => vv.mudar({ scale: 1.15, width: 390 / 1.15, height: 500 / 1.15, offsetTop: 120 }));
    expect(hook.result.current).toBe(true);
  });

  it("Small shrinkage from browser-bar movement is not keyboard", () => {
    const { hook } = mount();
    act(() => vv.mudar({ height: 760 }));
    expect(hook.result.current).toBe(false);
  });

  it("Inactive mode neither listens nor writes", () => {
    const spy = vi.spyOn(vv, "addEventListener");
    const { el, hook } = mount(false);
    expect(spy).not.toHaveBeenCalled();
    expect(el.style.getPropertyValue("--vv-altura")).toBe("");
    expect(hook.result.current).toBe(false);
  });

  it("Fine desktop pointer disables detection because window shrinking is not keyboard", () => {
    coarse = false;
    const { el, hook } = mount();
    act(() => vv.mudar({ height: 400 }));
    expect(hook.result.current).toBe(false);
    expect(el.style.getPropertyValue("--vv-altura")).toBe("");
  });

  it("Disabling clears variables and reports closed", () => {
    const { el, hook } = mount();
    act(() => vv.mudar({ height: 500 }));
    expect(hook.result.current).toBe(true);
    hook.rerender({ a: false });
    expect(hook.result.current).toBe(false);
    expect(el.style.getPropertyValue("--vv-altura")).toBe("");
    expect(el.style.getPropertyValue("--vv-topo")).toBe("");
  });

  it("Without visualViewport, remains closed without variables and uses 100dvh", () => {
    vi.stubGlobal("visualViewport", undefined);
    const { el, hook } = mount();
    expect(hook.result.current).toBe(false);
    expect(el.style.getPropertyValue("--vv-altura")).toBe("");
  });
});
