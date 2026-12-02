import { act, renderHook } from "@testing-library/react";
import { beforeEach, describe, expect, it } from "vitest";

import { CHAVE_DA_DENSIDADE, useDensidadeDoQuadro } from "./useDensidadeDoQuadro";

describe("board density hook", () => {
  beforeEach(() => {
    window.localStorage.clear();
  });

  it("starts comfortable even with 'compacta' stored — the first render is the server render", () => {
    window.localStorage.setItem(CHAVE_DA_DENSIDADE, "compacta");

    const { result } = renderHook(() => useDensidadeDoQuadro());
    expect(result.current.compacta).toBe(true);
  });

  it("stays comfortable when nothing is stored", () => {
    const { result } = renderHook(() => useDensidadeDoQuadro());
    expect(result.current.compacta).toBe(false);
    expect(result.current.densidade).toBe("confortavel");
  });

  it("toggling persists in the browser — F5 retains the choice", () => {
    const { result } = renderHook(() => useDensidadeDoQuadro());

    act(() => result.current.alternar());
    expect(result.current.compacta).toBe(true);
    expect(window.localStorage.getItem(CHAVE_DA_DENSIDADE)).toBe("compacta");

    act(() => result.current.alternar());
    expect(result.current.compacta).toBe(false);
    expect(window.localStorage.getItem(CHAVE_DA_DENSIDADE)).toBe("confortavel");
  });

  it("a browser refusing localStorage (private mode) does not break the board", () => {
    const original = window.localStorage.setItem;
    window.localStorage.setItem = () => {
      throw new Error("QuotaExceededError");
    };

    try {
      const { result } = renderHook(() => useDensidadeDoQuadro());
      act(() => result.current.alternar());
      expect(result.current.compacta).toBe(true);
    } finally {
      window.localStorage.setItem = original;
    }
  });
});
