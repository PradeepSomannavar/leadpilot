import { afterEach, describe, expect, it, vi } from "vitest";
import { cleanup, fireEvent, render, screen } from "@testing-library/react";

import {
  InboxFilters,
  visibleInboxTabs,
  type InboxFiltersValue,
} from "@/components/inbox/InboxFilters";

vi.mock("@/hooks/auth/AuthProvider", () => ({
  useAuth: () => ({
    activeOrg: { orgId: "org-1", name: "Org", role: "manager", visibility_mode: "all" },
  }),
}));
vi.mock("@/hooks/channels/useChannelSessions", () => ({
  channelLabel: (c: { display_name: string }) => c.display_name,
  useChannelSessions: () => ({ data: [] }),
}));
vi.mock("@/hooks/inbox/useConversationTags", () => ({
  useConversationTagVocabulary: () => ({ data: [] }),
}));
vi.mock("@/hooks/contacts/useContactTagVocabulary", () => ({
  useContactTagVocabulary: () => ({ data: [] }),
}));


vi.mock("@/hooks/inbox/useConversationCounts", () => ({
  useConversationCounts: () => ({
    data: { fila: 47, automatico: 12, mine: 8, all: 130, closed: 25, archived: 9 },
  }),
}));

const VALUE: InboxFiltersValue = { tab: "ai", search: "", onlyUnread: false };

afterEach(cleanup);

function range(): HTMLElement {
  const list = screen.getByRole("tablist");
  expect(list, "a faixa de abas não renderizou").toBeTruthy();
  return list;
}

describe("Inbox banner — breaks instead of hiding tab (#2745)", () => {
  it("the track has `flex-wrap` — without it it ROLLS and the right end is behind the arrow", () => {
    render(<InboxFilters value={VALUE} onChange={() => {}} />);
    expect(
      range().className.split(/\s+/),
      "`flex-wrap` sumiu da faixa: as abas voltam a rolar para fora da coluna em 1280px (#2745)",
    ).toContain("flex-wrap");
  });

  it("`gap-x-1` accompanies — this is what leaves 272px on 2 lines instead of 3", () => {
    render(<InboxFilters value={VALUE} onChange={() => {}} />);


    expect(
      range().className.split(/\s+/),
      "`gap-x-1` sumiu: a faixa padrão em 1280px ganha uma terceira linha de abas (#2745)",
    ).toContain("gap-x-1");
  });

  it("the SIX tabs are on the strip, with the entire labels", () => {
    render(<InboxFilters value={VALUE} onChange={() => {}} />);
    const tabs = screen.getAllByRole("tab");
    expect(tabs).toHaveLength(6);
    for (const label of ["Automatic", "Queue", "Mine", "All", "Closed", "Archived"]) {
      expect(
        screen.getByRole("tab", { name: new RegExp(label) }),
        `a aba "${label}" não está na faixa`,
      ).toBeInTheDocument();
    }
  });

  it("breaking the line does not change the FILTER: clicking on Archived sends tab=archived", () => {
    const onChange = vi.fn();
    render(<InboxFilters value={VALUE} onChange={onChange} />);


    fireEvent.mouseDown(screen.getByRole("tab", { name: /Archived/ }));
    expect(onChange).toHaveBeenCalledWith({ ...VALUE, tab: "archived" });
  });

  it("tab order and values have not changed (#2498)", () => {
    render(<InboxFilters value={VALUE} onChange={() => {}} />);


    expect(visibleInboxTabs("manager", "all")).toEqual([
      "ai",
      "unassigned",
      "mine",
      "all",
      "closed",
      "archived",
    ]);
    expect(screen.getAllByRole("tab").map((a) => a.textContent?.replace(/\s+/g, ""))).toEqual([
      "Automatic12",
      "Queue47",
      "Mine8",
      "All130",
      "Closed25",
      "Archived9",
    ]);
  });
});
