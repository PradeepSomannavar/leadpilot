import { describe, expect, it } from "vitest";
import { FILTERS_KEY, saveRememberedFilters, readRememberedFilters } from "./filtros-lembrados";

function storage(initial: Record<string, string> = {}) {
  const data = { ...initial };
  return {
    dados: data,
    getItem: (k: string): string | null => data[k] ?? null,
    setItem: (k: string, v: string) => {
      data[k] = v;
    },
  };
}

describe("remembered Inbox filters", () => {
  it("stores and reads number and unread filters separately per organization", () => {
    const s = storage();
    saveRememberedFilters(s, "org-a", { channel_session_id: "num-a", onlyUnread: true });
    saveRememberedFilters(s, "org-b", { channel_session_id: "num-b" });
    expect(readRememberedFilters(s, "org-a")).toEqual({ channel_session_id: "num-a", onlyUnread: true });
    expect(readRememberedFilters(s, "org-b")).toEqual({ channel_session_id: "num-b" });
    expect(readRememberedFilters(s, "org-c")).toEqual({});
  });

  it("disabling filters clears remembered values", () => {
    const s = storage();
    saveRememberedFilters(s, "org-a", { channel_session_id: "num", onlyUnread: true });
    saveRememberedFilters(s, "org-a", {});
    expect(readRememberedFilters(s, "org-a")).toEqual({});
  });

  it("garbage or blocked storage does not break the screen", () => {
    expect(readRememberedFilters(storage({ [FILTERS_KEY]: "{quebrado" }), "org-a")).toEqual({});
    expect(readRememberedFilters(storage({ [FILTERS_KEY]: '{"org-a":{"onlyUnread":"sim"}}' }), "org-a")).toEqual({});
    expect(readRememberedFilters(null, "org-a")).toEqual({});
    const filled = { getItem: () => null, setItem: () => { throw new Error("QuotaExceeded"); } };
    expect(() => saveRememberedFilters(filled, "org-a", { onlyUnread: true })).not.toThrow();
  });
});
