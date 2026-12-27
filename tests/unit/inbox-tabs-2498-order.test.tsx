import { readFileSync } from "node:fs";

import { cleanup, render, screen } from "@testing-library/react";
import { afterEach, beforeEach, describe, expect, it, vi } from "vitest";

import { InboxFilters, visibleInboxTabs, type InboxFiltersValue } from "@/components/inbox/InboxFilters";
import type { ActiveOrg } from "@/lib/auth/types";

const activeOrgRef: { current: ActiveOrg | null } = { current: null };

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
  useConversationCounts: () => ({
    data: { fila: 3, mine: 2, all: 5, automatico: 7, closed: 4, archived: 1 },
  }),
}));

const VALUE: InboxFiltersValue = { tab: "ai", search: "", onlyUnread: false };


function tabsRenderizadas(): string[] {
  return screen
    .getAllByRole("tab")
    .map((el) => (el.textContent ?? "").replace(/\d+$/, "").trim());
}

beforeEach(() => {
  activeOrgRef.current = { orgId: "org-1", name: "Org", role: "manager", visibility_mode: "all" };
});
afterEach(cleanup);

describe("the six tabs, in the order requested by #2498", () => {
  it("Automatic, Queue, My, All, Closed, Archived — in that order", () => {
    render(<InboxFilters value={VALUE} onChange={() => {}} />);
    expect(tabsRenderizadas()).toEqual([
      "Automatic",
      "Queue",
      "Mine",
      "All",
      "Closed",
      "Archived",
    ]);
  });

  it("the VALUES and labels are the SAME as before, just reordered", () => {
    const source = readFileSync("components/inbox/InboxFilters.tsx", "utf8");
    const pairs = [...source.matchAll(/\{\s*value:\s*"(\w+)",\s*label:\s*"([^"]+)"\s*\}/g)].map(
      ([, value, label]) => `${value}=${label}`,
    );
    expect(pairs).toEqual([
      "ai=Automatic",
      "unassigned=Queue",
      "mine=Mine",
      "all=All",
      "closed=Closed",
      "archived=Archived",
    ]);
  });

  it("each tab continues with ITS counter (nothing has changed keys)", () => {
    render(<InboxFilters value={VALUE} onChange={() => {}} />);
    expect(screen.getByRole("tab", { name: /^Automatic/ })).toHaveTextContent("7");
    expect(screen.getByRole("tab", { name: /^Queue/ })).toHaveTextContent("3");
    expect(screen.getByRole("tab", { name: /^Mine/ })).toHaveTextContent("2");
    expect(screen.getByRole("tab", { name: /^All/ })).toHaveTextContent("5");
    expect(screen.getByRole("tab", { name: /^Closed/ })).toHaveTextContent("4");
    expect(screen.getByRole("tab", { name: /^Archived/ })).toHaveTextContent("1");
  });
});

describe("only the order changes — permissions remain who they were", () => {
  it("manager sees the six, with 'All' in the middle", () => {
    expect(visibleInboxTabs("manager", "all")).toEqual([
      "ai",
      "unassigned",
      "mine",
      "all",
      "closed",
      "archived",
    ]);
  });

  it("agent in own* mode follows WITHOUT 'All' — and with the other five in the new order", () => {


    expect(visibleInboxTabs("agent", "own")).toEqual([
      "ai",
      "unassigned",
      "mine",
      "closed",
      "archived",
    ]);
  });

  it("agent with visibility 'all' has the six, 'All' in its position", () => {
    expect(visibleInboxTabs("agent", "all")).toEqual([
      "ai",
      "unassigned",
      "mine",
      "all",
      "closed",
      "archived",
    ]);
  });

  it("the active tab can still be ANY of the six", () => {


    render(<InboxFilters value={{ ...VALUE, tab: "closed" }} onChange={() => {}} />);
    const active = screen.getByRole("tab", { selected: true });
    expect(active.textContent ?? "").toMatch(/^Closed/);
  });
});
