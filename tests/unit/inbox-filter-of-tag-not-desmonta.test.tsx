import { afterEach, beforeEach, describe, expect, it, vi } from "vitest";
import { cleanup, render, screen } from "@testing-library/react";
import userEvent from "@testing-library/user-event";

import { InboxFilters, type InboxFiltersValue } from "@/components/inbox/InboxFilters";
import type * as CanaisModule from "@/hooks/channels/useChannelSessions";
import type { ChannelSession } from "@/hooks/channels/useChannelSessions";
import type { ActiveOrg } from "@/lib/auth/types";

const activeOrgRef: { current: ActiveOrg | null } = { current: null };
vi.mock("@/hooks/auth/AuthProvider", () => ({
  useAuth: () => ({ activeOrg: activeOrgRef.current }),
}));
vi.mock("@/hooks/channels/useChannelSessions", async (original) => {
  const real = await original<typeof CanaisModule>();
  return { ...real, useChannelSessions: () => ({ data: [] as ChannelSession[] }) };
});

const tagsRef: { current: string[] | undefined } = { current: undefined };
const tagsContactRef: { current: string[] | undefined } = { current: undefined };
vi.mock("@/hooks/inbox/useConversationTags", () => ({
  useConversationTagVocabulary: () => ({ data: tagsRef.current }),
}));
vi.mock("@/hooks/contacts/useContactTagVocabulary", () => ({
  useContactTagVocabulary: () => ({ data: tagsContactRef.current }),
}));
vi.mock("@/hooks/inbox/useConversationCounts", () => ({
  useConversationCounts: () => ({ data: { fila: 3, mine: 2, all: 5 } }),
}));

const VALUE: InboxFiltersValue = { tab: "unassigned", search: "", onlyUnread: false };
const TRIGGER = "Filter by tag";

const trigger = (withMenuOpen = false) =>
  screen.queryByRole("button", { name: TRIGGER, ...(withMenuOpen ? { hidden: true } : {}) });

beforeEach(() => {


  Element.prototype.hasPointerCapture = vi.fn(() => false);
  Element.prototype.setPointerCapture = vi.fn();
  Element.prototype.releasePointerCapture = vi.fn();
  Element.prototype.scrollIntoView = vi.fn();
  activeOrgRef.current = { orgId: "org-1", name: "Org", role: "manager", visibility_mode: "all" };
  tagsRef.current = ["retorno"];
  tagsContactRef.current = ["vip"];
});
afterEach(cleanup);

async function opensMenu() {
  const user = userEvent.setup({ delay: null });
  const screenLocal = render(<InboxFilters value={VALUE} onChange={() => {}} />);
  await user.click(screen.getByRole("button", { name: TRIGGER }));
  expect(screen.getByRole("menuitemcheckbox", { name: /vip/ })).toBeInTheDocument();
  expect(screen.getByRole("menuitemcheckbox", { name: /retorno/ })).toBeInTheDocument();
  return screenLocal;
}

describe("open tag menu survives vocabulary swing", () => {
  it("vocabulary returning to UNDEFINED does not bring down the menu", async () => {
    const { rerender } = await opensMenu();

    tagsRef.current = undefined;
    tagsContactRef.current = undefined;
    rerender(<InboxFilters value={VALUE} onChange={() => {}} />);

    expect(trigger(true)).toBeInTheDocument();
    expect(screen.getByRole("menuitemcheckbox", { name: /vip/ })).toBeInTheDocument();
  });

  it("vocabulary returning EMPTY from a render does not bring down the menu", async () => {
    const { rerender } = await opensMenu();

    tagsRef.current = [];
    tagsContactRef.current = [];
    rerender(<InboxFilters value={VALUE} onChange={() => {}} />);

    expect(trigger(true)).toBeInTheDocument();
    expect(screen.getByRole("menuitemcheckbox", { name: /vip/ })).toBeInTheDocument();
  });
});

describe("non-regression: what parole protected", () => {
  it("organization that never had a label does not get a dead selector", () => {
    tagsRef.current = [];
    tagsContactRef.current = [];
    render(<InboxFilters value={VALUE} onChange={() => {}} />);
    expect(trigger()).not.toBeInTheDocument();
  });

  it("vocabulary in flight, with nothing known yet: trigger in loading", () => {
    tagsRef.current = undefined;
    tagsContactRef.current = undefined;
    render(<InboxFilters value={VALUE} onChange={() => {}} />);
    expect(trigger()).toBeInTheDocument();
  });

  it("orphan filter maintains the valve: the selector appears with the label that disappeared from the vocabulary", () => {
    tagsRef.current = ["retorno"];
    tagsContactRef.current = [];
    render(<InboxFilters value={{ ...VALUE, tag: "apagada" }} onChange={() => {}} />);
    expect(trigger()).toBeInTheDocument();
  });

  it("TWO-label orphan filter also maintains valve (#1274)", () => {
    tagsRef.current = ["retorno"];
    tagsContactRef.current = [];
    render(
      <InboxFilters value={{ ...VALUE, tag: ["retorno", "apagada"] }} onChange={() => {}} />,
    );
    expect(trigger()).toBeInTheDocument();
  });
});

describe("AND/OR mode only marks the active mode (#1274)", () => {
  async function opensWithTwo(tagMode?: "ou") {
    const user = userEvent.setup({ delay: null });
    render(
      <InboxFilters value={{ ...VALUE, tag: ["vip", "retorno"], tagMode }} onChange={() => {}} />,
    );
    await user.click(screen.getByRole("button", { name: TRIGGER }));
    return {
      e: screen.getByRole("menuitemradio", { name: "All (AND)" }),
      ou: screen.getByRole("menuitemradio", { name: "Any (OR)" }),
    };
  }

  it("with OR active, only the OR is marked", async () => {
    const { e, ou } = await opensWithTwo("ou");
    expect(ou).toHaveAttribute("aria-checked", "true");
    expect(e).toHaveAttribute("aria-checked", "false");
  });

  it("no mode (E, the default), only E is marked", async () => {
    const { e, ou } = await opensWithTwo();
    expect(e).toHaveAttribute("aria-checked", "true");
    expect(ou).toHaveAttribute("aria-checked", "false");
  });
});
