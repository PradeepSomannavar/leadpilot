import { act, cleanup, fireEvent, render, screen } from "@testing-library/react";
import { afterEach, beforeEach, describe, expect, it, vi } from "vitest";

import type { ActiveOrg } from "@/lib/auth/types";

const activeOrgRef: { current: ActiveOrg | null } = {
  current: { orgId: "org-1", name: "Org", role: "admin", visibility_mode: "all" },
};

vi.mock("@/hooks/auth/AuthProvider", () => ({
  useAuth: () => ({ activeOrg: activeOrgRef.current }),
}));
vi.mock("@/hooks/channels/useChannelSessions", () => ({
  useChannelSessions: () => ({ data: [] }),
  channelLabel: () => "canal",
}));
vi.mock("@/hooks/inbox/useConversationTags", () => ({
  useConversationTagVocabulary: () => ({ data: [] }),
}));
vi.mock("@/hooks/contacts/useContactTagVocabulary", () => ({
  useContactTagVocabulary: () => ({ data: [] }),
}));
vi.mock("@/hooks/inbox/useConversationCounts", () => ({
  useConversationCounts: () => ({ data: { unassigned: 3, mine: 2, all: 5, closed: 1 } }),
}));

const { InboxFilters } = await import("@/components/inbox/InboxFilters");
type Value = import("@/components/inbox/InboxFilters").InboxFiltersValue;

beforeEach(() => vi.useFakeTimers());
afterEach(() => {
  vi.useRealTimers();
  cleanup();
});

describe("search debounce does not undo the tab switch", () => {
  it("⭐ typing and switching tabs in <250 ms preserves the NEW TAB", () => {
    let current: Value = { tab: "unassigned", search: "", onlyUnread: false };
    const onChange = vi.fn((next: Value) => {
      current = next;
    });

    const { rerender } = render(<InboxFilters value={current} onChange={onChange} />);
    fireEvent.change(screen.getByLabelText(/Search conversations/i), {
      target: { value: "ana" },
    });


    act(() => {
      onChange({ ...current, tab: "all" });
    });
    rerender(<InboxFilters value={current} onChange={onChange} />);

    act(() => {
      vi.advanceTimersByTime(300);
    });

    expect(current.tab, "a aba nova foi desfeita pelo timer do debounce").toBe("all");
  });

  it("CONTROL: the typed search ARRIVES — the fix cannot silence the debounce", () => {

    let current: Value = { tab: "unassigned", search: "", onlyUnread: false };
    const onChange = vi.fn((next: Value) => {
      current = next;
    });

    const { rerender } = render(<InboxFilters value={current} onChange={onChange} />);
    fireEvent.change(screen.getByLabelText(/Search conversations/i), {
      target: { value: "ana" },
    });
    rerender(<InboxFilters value={current} onChange={onChange} />);

    act(() => {
      vi.advanceTimersByTime(300);
    });

    expect(current.search).toBe("ana");
  });

  it("CONTROL: without typing anything, debounce does not trigger any changes", () => {


    const onChange = vi.fn();
    const value: Value = { tab: "unassigned", search: "", onlyUnread: false };
    render(<InboxFilters value={value} onChange={onChange} />);
    act(() => {
      vi.advanceTimersByTime(300);
    });
    expect(onChange).not.toHaveBeenCalled();
  });
});
