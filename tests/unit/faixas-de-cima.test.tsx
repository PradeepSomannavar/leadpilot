import { readFileSync } from "node:fs";

import { act, render } from "@testing-library/react";
import { afterEach, beforeEach, describe, expect, it, vi } from "vitest";

import { FaixasDeCima, VARIAVEL_DAS_FAIXAS } from "@/components/shell/FaixasDeCima";

let height = 0;
let warn: (() => void) | null = null;

class ResizeObserverFalse {
  constructor(cb: () => void) {
    warn = cb;
  }
  observe() {}
  disconnect() {
    warn = null;
  }
}

beforeEach(() => {
  height = 0;
  warn = null;
  vi.stubGlobal("ResizeObserver", ResizeObserverFalse);
  vi.spyOn(HTMLElement.prototype, "getBoundingClientRect").mockImplementation(
    () => ({ height: height, width: 390, top: 0, left: 0, right: 390, bottom: height, x: 0, y: 0, toJSON: () => ({}) }) as DOMRect,
  );
});

afterEach(() => {
  vi.unstubAllGlobals();
  vi.restoreAllMocks();
  document.documentElement.style.removeProperty(VARIAVEL_DAS_FAIXAS);
});

const read = () => document.documentElement.style.getPropertyValue(VARIAVEL_DAS_FAIXAS);

describe("FaixasDeCima", () => {
  it("publishes the measured height in <html>", () => {
    height = 48;
    render(<FaixasDeCima><div>faixa</div></FaixasDeCima>);
    expect(read()).toBe("48px");
  });

  it("updates when the track changes height (line break, new track)", () => {
    height = 48;
    render(<FaixasDeCima><div>faixa</div></FaixasDeCima>);
    height = 92;
    act(() => warn?.());
    expect(read()).toBe("92px");
  });

  it("disassemble removes the variable — no one discounts a track that doesn't exist", () => {
    height = 48;
    const { unmount } = render(<FaixasDeCima><div>faixa</div></FaixasDeCima>);
    unmount();
    expect(read()).toBe("");
  });

  it("the wrapper is what sticks to the top: in a common <div> the bands would roll together", () => {
    const { container } = render(<FaixasDeCima><div>faixa</div></FaixasDeCima>);
    const involucro = container.firstElementChild as HTMLElement;
    expect(involucro.className).toMatch(/\bsticky\b/);
    expect(involucro.className).toMatch(/\btop-0\b/);
  });
});

describe("who discounts the tracks", () => {
  it("Inbox shell and grid read variable", () => {
    const casca = readFileSync("app/app/_components/AppShell.tsx", "utf8");
    const inbox = readFileSync("components/inbox/InboxLayout.tsx", "utf8");

    expect(casca.split("min-h-[calc(100dvh-var(--faixas-de-cima,0px))]").length - 1).toBe(2);
    expect(inbox).toMatch(/h-\[calc\(100dvh-var\(--faixas-de-cima,0px\)-3\.5rem/);
  });

  it("the top and side bar stick BELOW the bands, without going under them", () => {
    const top = readFileSync("components/shell/TopBar.tsx", "utf8");
    const side = readFileSync("components/shell/Sidebar.tsx", "utf8");
    expect(top).toMatch(/<header className="sticky top-\[var\(--faixas-de-cima,0px\)\] /);
    expect(side).toMatch(
      /"sticky top-\[var\(--faixas-de-cima,0px\)\] z-30 flex h-\[calc\(100dvh-var\(--faixas-de-cima,0px\)\)\] /,
    );
  });

  it("/app layout wraps the tracks with it", () => {
    const layout = readFileSync("app/app/layout.tsx", "utf8");
    expect(layout).toMatch(/<FaixasDeCima>\s*<ImpersonateBanner[\s\S]*?<\/FaixasDeCima>/);
  });
});
