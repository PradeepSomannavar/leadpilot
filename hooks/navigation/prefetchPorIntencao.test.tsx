import { renderHook } from "@testing-library/react";
import { beforeEach, describe, expect, it, vi } from "vitest";

const { prefetch } = vi.hoisted(() => ({ prefetch: vi.fn() }));

vi.mock("next/navigation", () => ({ useRouter: () => ({ prefetch }) }));

import { usePrefetchPorIntencao } from "./prefetchPorIntencao";

beforeEach(() => {
  prefetch.mockClear();
});

describe("intent-based prefetch hook", () => {
  it("requests nothing on mount — the menu does not prefetch automatically", () => {
    renderHook(() => usePrefetchPorIntencao());
    expect(prefetch).not.toHaveBeenCalled();
  });

  it("disables automatic Link prefetch alongside the other controls", () => {
    const { result } = renderHook(() => usePrefetchPorIntencao());
    expect(result.current("/app/inbox").prefetch).toBe(false);
  });

  it("requests on pointer and focus — both signals precede clicking", () => {
    const { result } = renderHook(() => usePrefetchPorIntencao());
    const inbox = result.current("/app/inbox");
    inbox.onPointerEnter();
    expect(prefetch).toHaveBeenCalledWith("/app/inbox");

    const calendar = result.current("/app/agenda");
    calendar.onFocus();
    expect(prefetch).toHaveBeenCalledWith("/app/agenda");
  });

  it("does not repeat destination requests: pointer entry and exit do not create a burst", () => {
    const { result } = renderHook(() => usePrefetchPorIntencao());
    const inbox = result.current("/app/inbox");
    inbox.onPointerEnter();
    inbox.onPointerEnter();
    inbox.onFocus();
    expect(prefetch).toHaveBeenCalledTimes(1);
  });
});
