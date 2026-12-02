import { afterEach, beforeEach, describe, expect, it, vi } from "vitest";
import { act, cleanup, fireEvent, render, screen } from "@testing-library/react";

import { InboxFilters, visibleInboxTabs, type InboxFiltersValue } from "@/components/inbox/InboxFilters";
import type * as CanaisModule from "@/hooks/channels/useChannelSessions";
import type { ChannelSession } from "@/hooks/channels/useChannelSessions";
import type { ActiveOrg } from "@/lib/auth/types";

const activeOrgRef: { current: ActiveOrg | null } = { current: null };

const channelsRef: { current: ChannelSession[] | undefined } = { current: [] };

vi.mock("@/hooks/auth/AuthProvider", () => ({
  useAuth: () => ({ activeOrg: activeOrgRef.current }),
}));


vi.mock("@/hooks/channels/useChannelSessions", async (original) => {
  const real = await original<typeof CanaisModule>();
  return { ...real, useChannelSessions: () => ({ data: channelsRef.current }) };
});

const tagsRef: { current: string[] | undefined } = { current: [] };

const tagsContactRef: { current: string[] | undefined } = { current: [] };
vi.mock("@/hooks/inbox/useConversationTags", () => ({
  useConversationTagVocabulary: () => ({ data: tagsRef.current }),
}));
vi.mock("@/hooks/contacts/useContactTagVocabulary", () => ({
  useContactTagVocabulary: () => ({ data: tagsContactRef.current }),
}));
vi.mock("@/hooks/inbox/useConversationCounts", () => ({
  useConversationCounts: () => ({ data: { unassigned: 3, mine: 2, all: 5 } }),
}));

const VALUE: InboxFiltersValue = { tab: "unassigned", search: "", onlyUnread: false };

function setOrg(role: ActiveOrg["role"], visibility_mode: ActiveOrg["visibility_mode"]) {
  activeOrgRef.current = { orgId: "org-1", name: "Org", role, visibility_mode };
}

function channel(over: Partial<ChannelSession> = {}): ChannelSession {
  return {
    id: "canal-1",
    waha_session_name: "org_1111_aaa",
    display_name: "Sales",
    phone_number: "5511999999999",
    status: "WORKING",
    status_reason: null,
    last_health_check_at: null,
    last_status_change_at: null,
    daily_message_limit: 250,
    is_warmup_complete: null,
    created_at: "2026-08-01T00:00:00Z",
    ...over,
  };
}

const SELECTOR = "Filter by WhatsApp number";

beforeEach(() => {
  setOrg("agent", "own_and_unassigned");
  channelsRef.current = [];
  tagsRef.current = [];
  tagsContactRef.current = [];
});
afterEach(cleanup);

describe("visibleInboxTabs (pure view logic)", () => {
  it("agent in own_and_unassigned DOES NOT see 'all'", () => {
    expect(visibleInboxTabs("agent", "own_and_unassigned")).not.toContain("all");
  });
  it("agent in 'own' DOES NOT see 'all'", () => {
    expect(visibleInboxTabs("agent", "own")).not.toContain("all");
  });
  it("agent in 'own_and_sector' SEE 'all' (this is where the sector colleague's conversation appears)", () => {
    expect(visibleInboxTabs("agent", "own_and_sector")).toContain("all");
  });
  it("agent in 'all' SEES 'all'", () => {
    expect(visibleInboxTabs("agent", "all")).toContain("all");
  });
  it("manager always sees 'all' (org-wide read)", () => {
    expect(visibleInboxTabs("manager", "own")).toContain("all");
  });
  it("viewer always sees 'all' (org-wide read)", () => {
    expect(visibleInboxTabs("viewer", "own")).toContain("all");
  });
  it("admin always sees 'all'", () => {
    expect(visibleInboxTabs("admin", "own")).toContain("all");
  });
  it("the 3 named views exist (My/Queue/All) for manager", () => {
    const tabs = visibleInboxTabs("manager", "own_and_unassigned");
    expect(tabs).toEqual(expect.arrayContaining(["mine", "unassigned", "all"]));
  });
});

describe("InboxFilters render — 3 views + scope", () => {
  it("centers the selected tab and indicates tabs outside the column", () => {
    setOrg("manager", "all");
    let onResize: ResizeObserverCallback = () => {};
    const disconnect = vi.fn();
    vi.stubGlobal("ResizeObserver", class {
      constructor(callback: ResizeObserverCallback) { onResize = callback; }
      observe() {}
      disconnect = disconnect;
    });

    try {
      const onChange = vi.fn();
      const { rerender } = render(<InboxFilters value={VALUE} onChange={onChange} />);
      const list = screen.getByRole("tablist");
      let width = 180;
      Object.defineProperty(list, "clientWidth", { configurable: true, get: () => width });
      Object.defineProperty(list, "scrollWidth", { configurable: true, value: 520 });
      vi.spyOn(list, "getBoundingClientRect").mockReturnValue({ left: 0 } as DOMRect);
      const all = screen.getByRole("tab", { name: /All/ });
      Object.defineProperty(all, "offsetWidth", { configurable: true, value: 40 });
      vi.spyOn(all, "getBoundingClientRect").mockImplementation(
        () => ({ left: 210 - list.scrollLeft }) as DOMRect,
      );
      rerender(<InboxFilters value={{ ...VALUE, tab: "all" }} onChange={onChange} />);
      expect(list.scrollLeft).toBe(140);
      expect(screen.getByRole("button", { name: "Previous tab" })).toBeInTheDocument();
      expect(screen.getByRole("button", { name: "Next tab" })).toBeInTheDocument();
      fireEvent.click(screen.getByRole("button", { name: "Next tab" }));
      expect(onChange).toHaveBeenCalledWith({ ...VALUE, tab: "closed" });

      width = 260;
      act(() => onResize([], {} as ResizeObserver));
      expect(list.scrollLeft).toBe(100);

      const archived = screen.getByRole("tab", { name: /Archived/ });
      Object.defineProperty(archived, "offsetWidth", { configurable: true, value: 60 });
      vi.spyOn(archived, "getBoundingClientRect").mockImplementation(
        () => ({ left: 430 - list.scrollLeft }) as DOMRect,
      );
      rerender(<InboxFilters value={{ ...VALUE, tab: "archived" }} onChange={onChange} />);
      expect(list.scrollLeft).toBe(260);
      expect(screen.getByRole("button", { name: "Previous tab" })).toBeInTheDocument();
      expect(screen.queryByRole("button", { name: "Next tab" })).not.toBeInTheDocument();
      expect(screen.getByRole("tab", { name: /Archived/ })).toHaveAttribute("data-state", "active");
    } finally {
      vi.unstubAllGlobals();
    }
    expect(disconnect).toHaveBeenCalled();
  });

  it("agent in own* mode: shows My and Queue, hides All", () => {
    setOrg("agent", "own_and_unassigned");
    render(<InboxFilters value={VALUE} onChange={() => {}} />);
    expect(screen.getByRole("tab", { name: /Mine/ })).toBeInTheDocument();
    expect(screen.getByRole("tab", { name: /Queue/ })).toBeInTheDocument();
    expect(screen.queryByRole("tab", { name: /All/ })).not.toBeInTheDocument();
  });

  it("manager: show all", () => {
    setOrg("manager", "own_and_unassigned");
    render(<InboxFilters value={VALUE} onChange={() => {}} />);
    expect(screen.getByRole("tab", { name: /All/ })).toBeInTheDocument();
  });

  it("counts per view are rendered (Queue=3, My=2)", () => {
    setOrg("manager", "all");
    render(<InboxFilters value={VALUE} onChange={() => {}} />);
    expect(screen.getByRole("tab", { name: /Queue/ })).toHaveTextContent("3");
    expect(screen.getByRole("tab", { name: /Mine/ })).toHaveTextContent("2");
    expect(screen.getByRole("tab", { name: /All/ })).toHaveTextContent("5");
  });
});

describe("InboxFilters — number picker and orphan filter", () => {
  it("just one number: there is nothing to toggle, the selector does not appear", () => {
    setOrg("manager", "all");
    channelsRef.current = [channel()];
    render(<InboxFilters value={VALUE} onChange={() => {}} />);
    expect(screen.queryByLabelText(SELECTOR)).not.toBeInTheDocument();
  });

  it("two numbers: the selector appears with both", () => {
    setOrg("manager", "all");
    channelsRef.current = [channel(), channel({ id: "canal-2", display_name: "Suporte" })];
    render(<InboxFilters value={VALUE} onChange={() => {}} />);
    expect(screen.getByLabelText(SELECTOR)).toBeInTheDocument();
  });

  it("filter points to number that was removed from the list: the selector STAYS and names the removed number", () => {
    setOrg("manager", "all");
    channelsRef.current = [channel()];
    render(
      <InboxFilters value={{ ...VALUE, channel_session_id: "canal-excluido" }} onChange={() => {}} />,
    );
    const selector = screen.getByLabelText(SELECTOR);
    expect(selector).toBeInTheDocument();
    expect(selector).toHaveTextContent("Number removed");
  });

  it("tag out of vocabulary: selector STAYS and offers the orphaned tag", () => {
    setOrg("manager", "all");
    tagsRef.current = [];
    render(
      <InboxFilters value={{ ...VALUE, tag: "etiqueta-orfa" }} onChange={() => {}} />,
    );
    const selector = screen.getByLabelText("Filter by tag");
    expect(selector).toBeInTheDocument();
    expect(selector).toHaveTextContent("etiqueta-orfa");
  });

  it("marker that only exists in CONTACT makes the selector appear", () => {
    setOrg("manager", "all");
    tagsContactRef.current = ["vip"];
    render(<InboxFilters value={VALUE} onChange={() => {}} />);
    expect(screen.getByLabelText("Filter by tag")).toBeInTheDocument();
  });

  it("marker that only exists in CONVERSA makes the selector appear", () => {
    setOrg("manager", "all");
    tagsRef.current = ["reclamacao"];
    render(<InboxFilters value={VALUE} onChange={() => {}} />);
    expect(screen.getByLabelText("Filter by tag")).toBeInTheDocument();
  });

  it("CONTROL: without vocabulary and WITHOUT filter, the tag selector does not appear", () => {


    setOrg("manager", "all");
    tagsRef.current = [];
    render(<InboxFilters value={VALUE} onChange={() => {}} />);
    expect(screen.queryByLabelText("Filter by tag")).not.toBeInTheDocument();
  });

  it("filter that matches the list: no 'Number removed'", () => {
    setOrg("manager", "all");
    channelsRef.current = [channel(), channel({ id: "canal-2", display_name: "Suporte" })];
    render(<InboxFilters value={{ ...VALUE, channel_session_id: "canal-2" }} onChange={() => {}} />);
    const selector = screen.getByLabelText(SELECTOR);
    expect(selector).toHaveTextContent("Suporte");
    expect(selector).not.toHaveTextContent("Number removed");
  });

  it("listing still loading: does not state that number has been removed", () => {
    setOrg("manager", "all");
    channelsRef.current = undefined;
    render(
      <InboxFilters value={{ ...VALUE, channel_session_id: "canal-1" }} onChange={() => {}} />,
    );
    expect(screen.queryByText("Number removed")).not.toBeInTheDocument();
  });
});
