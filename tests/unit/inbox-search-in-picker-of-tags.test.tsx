import { cleanup, render, screen } from "@testing-library/react";
import userEvent from "@testing-library/user-event";
import { afterEach, beforeEach, describe, expect, it, vi } from "vitest";

import { InboxFilters, type InboxFiltersValue } from "@/components/inbox/InboxFilters";
import type * as CanaisModule from "@/hooks/channels/useChannelSessions";
import type { ChannelSession } from "@/hooks/channels/useChannelSessions";
import type { ActiveOrg } from "@/lib/auth/types";

const h = vi.hoisted(() => ({
  contagens: vi.fn((org_Id: string | null, filters: Record<string, unknown>) => ({
    data: { fila: 3, mine: 2, all: 5 },
  })),
}));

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
  useConversationCounts: h.contagens,
}));

const TRIGGER = "Filter by tag";
const SEARCH = "Search tags";

const VALUE: InboxFiltersValue = { tab: "unassigned", search: "", onlyUnread: false };

function openMenu(value: InboxFiltersValue = VALUE) {
  const onChange = vi.fn();
  const user = userEvent.setup({ delay: null });
  render(<InboxFilters value={value} onChange={onChange} />);
  return { user, onChange };
}

beforeEach(() => {
  h.contagens.mockClear();
  activeOrgRef.current = { orgId: "org-1", name: "Org", role: "manager", visibility_mode: "all" };
  tagsRef.current = ["vip", "retorno"];
  tagsContactRef.current = ["quente"];

  const proto = window.HTMLElement.prototype as unknown as Record<string, unknown>;
  proto.hasPointerCapture ??= () => false;
  proto.setPointerCapture ??= () => undefined;
  proto.releasePointerCapture ??= () => undefined;
  proto.scrollIntoView ??= () => undefined;
});
afterEach(cleanup);


async function fieldOfSearchOpen(value: InboxFiltersValue = VALUE) {
  const ctx = openMenu(value);
  await ctx.user.click(screen.getByRole("button", { name: TRIGGER }));
  const field = screen.getByPlaceholderText(SEARCH) as HTMLInputElement;
  return { ...ctx, campo: field };
}

describe("the search field lives INSIDE the tag selector", () => {
  it("exists with the menu open, and the menu remains open with it in focus", async () => {
    const { campo: field } = await fieldOfSearchOpen();
    expect(field).toBeInTheDocument();
    expect(screen.getByRole("menuitemcheckbox", { name: /vip/ })).toBeInTheDocument();
  });

  it("the vocabulary continues to be listed in its entirety BEFORE any key", async () => {
    await fieldOfSearchOpen();
    for (const tag of ["quente", "retorno", "vip"]) {
      expect(screen.getByRole("menuitemcheckbox", { name: new RegExp(tag) })).toBeInTheDocument();
    }
  });
});

describe("typing filters — and only filters", () => {
  it("only labels that match the text are visible", async () => {
    const { user, campo: field } = await fieldOfSearchOpen();
    await user.type(field, "qu");

    expect(screen.getByRole("menuitemcheckbox", { name: /quente/ })).toBeInTheDocument();
    expect(screen.queryByRole("menuitemcheckbox", { name: /vip/ })).not.toBeInTheDocument();
    expect(screen.queryByRole("menuitemcheckbox", { name: /retorno/ })).not.toBeInTheDocument();
  });

  it("the search is by TEXT of the vocabulary already loaded — typing does not change the query", async () => {
    const { user, campo: field } = await fieldOfSearchOpen();
    expect(h.contagens).toHaveBeenCalled();
    const keyBefore = JSON.stringify(h.contagens.mock.calls[0]?.[1]);

    await user.type(field, "quente");

    const keyAfter = JSON.stringify(h.contagens.mock.calls.at(-1)?.[1]);
    expect(keyAfter).toBe(keyBefore);


    expect(h.contagens.mock.calls.at(-1)?.[1]).toMatchObject({ tag: [] });
  });
});

describe("filter preserves multiple selection and AND/OR mode (#2498)", () => {
  const TWO: InboxFiltersValue = {
    ...VALUE,
    tag: ["vip", "retorno"],
    tagMode: "ou",
  };

  it("choose two, search and clear: BOTH are still marked and OR is marked", async () => {
    const { user, campo: field, onChange } = await fieldOfSearchOpen(TWO);



    await user.type(field, "qu");
    expect(screen.getByRole("menuitemcheckbox", { name: /quente/ })).toBeInTheDocument();


    expect(onChange).not.toHaveBeenCalled();

    await user.clear(field);


    expect(screen.getByRole("menuitemcheckbox", { name: /vip/ })).toHaveAttribute(
      "aria-checked",
      "true",
    );
    expect(screen.getByRole("menuitemcheckbox", { name: /retorno/ })).toHaveAttribute(
      "aria-checked",
      "true",
    );


    expect(screen.getByRole("menuitemradio", { name: "Any (OR)" })).toHaveAttribute(
      "aria-checked",
      "true",
    );
    expect(onChange).not.toHaveBeenCalled();
  });

  it("with the field filtering, you can add a third tag", async () => {
    const { user, campo: field, onChange } = await fieldOfSearchOpen(TWO);

    await user.type(field, "qu");
    await user.click(screen.getByRole("menuitemcheckbox", { name: /quente/ }));

    expect(onChange).toHaveBeenCalledTimes(1);
    expect(onChange.mock.calls[0]?.[0]).toMatchObject({
      tag: ["vip", "retorno", "quente"],
      tagMode: "ou",
    });
  });

  it("the search does not close the menu: the field remains alive after filtering", async () => {
    const { user, campo: field } = await fieldOfSearchOpen();
    await user.type(field, "v");
    expect(field.value).toBe("v");
    expect(screen.getByRole("menu")).toBeInTheDocument();
  });
});

describe("selector search ignores ACCENT (#4410)", () => {
  it("`orcamento` finds 'Budget sent', and `orçamento` also", async () => {
    tagsRef.current = ["Orçamento enviado", "vip"];

    const { user, campo: field } = await fieldOfSearchOpen();
    await user.type(field, "orcamento");
    expect(screen.getByRole("menuitemcheckbox", { name: /Orçamento enviado/ })).toBeInTheDocument();
    expect(screen.queryByRole("menuitemcheckbox", { name: /vip/ })).not.toBeInTheDocument();



    await user.clear(field);
    await user.type(field, "orçamento");
    expect(screen.getByRole("menuitemcheckbox", { name: /Orçamento enviado/ })).toBeInTheDocument();
    expect(screen.queryByRole("menuitemcheckbox", { name: /vip/ })).not.toBeInTheDocument();
  });
});
