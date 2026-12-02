import { afterEach, beforeEach, describe, expect, it, vi } from "vitest";
import { cleanup, render, screen } from "@testing-library/react";
import userEvent from "@testing-library/user-event";

import { InboxFilters, type InboxFiltersValue } from "@/components/inbox/InboxFilters";
import type * as CanaisModule from "@/hooks/channels/useChannelSessions";
import type { ActiveOrg } from "@/lib/auth/types";

const activeOrgRef: { current: ActiveOrg | null } = { current: null };
const tagsRef: { current: string[] } = { current: [] };

vi.mock("@/hooks/auth/AuthProvider", () => ({
  useAuth: () => ({ activeOrg: activeOrgRef.current }),
}));
vi.mock("@/hooks/channels/useChannelSessions", async (original) => {
  const real = await original<typeof CanaisModule>();
  return { ...real, useChannelSessions: () => ({ data: [] }) };
});

vi.mock("@/hooks/inbox/useConversationTags", () => ({
  useConversationTagVocabulary: (orgId: string | null) => ({
    data: orgId ? tagsRef.current : undefined,
  }),
}));
vi.mock("@/hooks/contacts/useContactTagVocabulary", () => ({
  useContactTagVocabulary: (orgId: string | null) => ({
    data: orgId ? tagsRef.current : undefined,
  }),
}));
vi.mock("@/hooks/inbox/useConversationCounts", () => ({
  useConversationCounts: () => ({ data: { unassigned: 1 } }),
}));

const TRIGGER = "Filter by tag";

const trigger = () => screen.queryByLabelText(TRIGGER);
const base: InboxFiltersValue = { tab: "unassigned", search: "", onlyUnread: false };

beforeEach(() => {

  Element.prototype.hasPointerCapture = vi.fn(() => false);
  Element.prototype.setPointerCapture = vi.fn();
  Element.prototype.releasePointerCapture = vi.fn();
  Element.prototype.scrollIntoView = vi.fn();
  activeOrgRef.current = {
    orgId: "org-1",
    name: "Org",
    role: "manager",
    visibility_mode: "all",
  };
  tagsRef.current = ["urgente", "vip"];
});
afterEach(cleanup);

describe("tag selector x vocabulary returning to undefined (doubles that respect orgId)", () => {
  it("with org resolved, selector is on screen", () => {
    render(<InboxFilters value={base} onChange={() => {}} />);
    expect(trigger()).not.toBeNull();
  });

  it("undefined vocabulary (null org in double): selector remains", () => {
    const { rerender } = render(<InboxFilters value={base} onChange={() => {}} />);
    expect(trigger()).not.toBeNull();

    activeOrgRef.current = null;
    rerender(<InboxFilters value={{ ...base }} onChange={() => {}} />);

    expect(trigger()).not.toBeNull();
  });

  it("with ORPHAN tag filter applied and undefined vocabulary, the orphan remains in the menu (you can undo it)", async () => {
    const withFilter: InboxFiltersValue = { ...base, tag: "apagada" };
    const { rerender } = render(<InboxFilters value={withFilter} onChange={() => {}} />);

    activeOrgRef.current = null;
    rerender(<InboxFilters value={{ ...withFilter }} onChange={() => {}} />);

    const user = userEvent.setup({ delay: null });
    await user.click(screen.getByRole("button", { name: TRIGGER }));
    expect(screen.getByRole("menuitemcheckbox", { name: /apagada/ })).toBeInTheDocument();
  });
});
