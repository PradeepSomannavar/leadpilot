import { afterEach, beforeEach, describe, expect, it, vi } from "vitest";
import { cleanup, render, screen } from "@testing-library/react";
import userEvent from "@testing-library/user-event";

import { InboxFilters, type InboxFiltersValue } from "@/components/inbox/InboxFilters";
import type * as CanaisModule from "@/hooks/channels/useChannelSessions";
import type { ActiveOrg } from "@/lib/auth/types";

const activeOrgRef: { current: ActiveOrg | null } = { current: null };
/** `undefined` = query in flight (or disabled by `enabled: !!orgId`). */
const tagsRef: { current: string[] | undefined } = { current: undefined };
const tagsContactRef: { current: string[] | undefined } = { current: undefined };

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
    data: orgId ? tagsContactRef.current : undefined,
  }),
}));
vi.mock("@/hooks/inbox/useConversationCounts", () => ({
  useConversationCounts: () => ({ data: { fila: 1 } }),
}));

const TRIGGER = "Filter by tag";
const trigger = () => screen.queryByLabelText(TRIGGER);
const base: InboxFiltersValue = { tab: "unassigned", search: "", onlyUnread: false };

beforeEach(() => {

  Element.prototype.hasPointerCapture = vi.fn(() => false);
  Element.prototype.setPointerCapture = vi.fn();
  Element.prototype.releasePointerCapture = vi.fn();
  Element.prototype.scrollIntoView = vi.fn();
  activeOrgRef.current = null;
  tagsRef.current = undefined;
  tagsContactRef.current = undefined;
});
afterEach(cleanup);

async function opensMenu() {
  const user = userEvent.setup({ delay: null });
  await user.click(screen.getByRole("button", { name: TRIGGER }));
  return user;
}

describe("(a) I don't know yet — null org / in-flight queries", () => {
  it("with filter applied: trigger is on screen, shows label and clears", async () => {
    const onChange = vi.fn();
    render(<InboxFilters value={{ ...base, tag: "vip" }} onChange={onChange} />);


    const button = trigger();
    expect(button).not.toBeNull();
    expect(button!.textContent).toContain("vip");

    const user = await opensMenu();

    expect(screen.getByText("Loading tags…")).toBeInTheDocument();

    const option = screen.getByRole("menuitemcheckbox", { name: /vip/ });
    expect(option).toHaveAttribute("aria-checked", "true");
    await user.click(option);
    expect(onChange).toHaveBeenCalledWith(
      expect.objectContaining({ tag: undefined, tagMode: undefined }),
    );
  });

  it('with filter applied: the "All tags" item also undoes the filter', async () => {
    const onChange = vi.fn();
    render(<InboxFilters value={{ ...base, tag: "vip" }} onChange={onChange} />);
    const user = await opensMenu();
    await user.click(screen.getByRole("menuitem", { name: "All tags" }));
    expect(onChange).toHaveBeenCalledWith(
      expect.objectContaining({ tag: undefined, tagMode: undefined }),
    );
  });

  it("no filter: the bar does not break and the trigger announces loading", async () => {
    render(<InboxFilters value={base} onChange={() => {}} />);

    expect(screen.getByLabelText("Search conversations")).toBeInTheDocument();
    expect(trigger()).not.toBeNull();

    await opensMenu();
    expect(screen.getByText("Loading tags…")).toBeInTheDocument();
    expect(screen.queryAllByRole("menuitemcheckbox")).toHaveLength(0);
  });

  it("org resolved but both queries still in flight: same state, same trigger", () => {
    activeOrgRef.current = {
      orgId: "org-1",
      name: "Org",
      role: "manager",
      visibility_mode: "all",
    };
    render(<InboxFilters value={{ ...base, tag: "vip" }} onChange={() => {}} />);
    expect(trigger()).not.toBeNull();
  });
});

describe("(b) I know, and it is empty", () => {
  it("no filter: continues without selector, like today", () => {
    activeOrgRef.current = {
      orgId: "org-1",
      name: "Org",
      role: "manager",
      visibility_mode: "all",
    };
    tagsRef.current = [];
    tagsContactRef.current = [];
    render(<InboxFilters value={base} onChange={() => {}} />);
    expect(trigger()).toBeNull();
  });

  it("with filter applied: the trigger remains, with the label visible and undoable", async () => {
    activeOrgRef.current = {
      orgId: "org-1",
      name: "Org",
      role: "manager",
      visibility_mode: "all",
    };
    tagsRef.current = [];
    tagsContactRef.current = [];
    const onChange = vi.fn();
    render(<InboxFilters value={{ ...base, tag: "apagada" }} onChange={onChange} />);

    expect(trigger()!.textContent).toContain("apagada");
    const user = await opensMenu();

    expect(screen.queryByText("Loading tags…")).toBeNull();
    await user.click(screen.getByRole("menuitemcheckbox", { name: /apagada/ }));
    expect(onChange).toHaveBeenCalledWith(expect.objectContaining({ tag: undefined }));
  });
});

describe("(c) I know, and there are items", () => {
  it("the selector appears with the options of the two boxes", async () => {
    activeOrgRef.current = {
      orgId: "org-1",
      name: "Org",
      role: "manager",
      visibility_mode: "all",
    };
    tagsRef.current = ["retorno"];
    tagsContactRef.current = ["vip"];
    render(<InboxFilters value={base} onChange={() => {}} />);

    expect(trigger()).not.toBeNull();
    await opensMenu();
    expect(screen.queryByText("Loading tags…")).toBeNull();
    expect(screen.getByRole("menuitemcheckbox", { name: /retorno/ })).toBeInTheDocument();
    expect(screen.getByRole("menuitemcheckbox", { name: /vip/ })).toBeInTheDocument();
  });
});

describe("open menu survives re-render from parent", () => {
  it("re-render with new value/onChange DOES NOT close the menu", async () => {
    activeOrgRef.current = {
      orgId: "org-1",
      name: "Org",
      role: "manager",
      visibility_mode: "all",
    };
    tagsRef.current = ["vip"];
    tagsContactRef.current = [];
    const { rerender } = render(<InboxFilters value={base} onChange={() => {}} />);
    await opensMenu();
    expect(screen.getByRole("menuitemcheckbox", { name: /vip/ })).toBeInTheDocument();



    rerender(<InboxFilters value={{ ...base }} onChange={() => {}} />);

    expect(screen.getByRole("menuitemcheckbox", { name: /vip/ })).toBeInTheDocument();
  });

  it("the filter turning empty with the menu open DOES NOT remove the menu from the screen", async () => {
    activeOrgRef.current = {
      orgId: "org-1",
      name: "Org",
      role: "manager",
      visibility_mode: "all",
    };
    tagsRef.current = ["vip"];
    tagsContactRef.current = [];
    const { rerender } = render(<InboxFilters value={base} onChange={() => {}} />);
    await opensMenu();

    tagsRef.current = [];
    tagsContactRef.current = [];
    rerender(<InboxFilters value={{ ...base }} onChange={() => {}} />);

    expect(screen.getByRole("menuitem", { name: "All tags" })).toBeInTheDocument();
  });
});
