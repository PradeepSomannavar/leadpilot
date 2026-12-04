import { describe, expect, it } from "vitest";

import { filtrosAuxiliaresDaContagem } from "@/app/api/v1/conversations/counts/route";
import { tabToFilter } from "@/components/inbox/InboxLayout";
import type { ConversationsFilters } from "@/hooks/inbox/useConversationsRealtime";
import { filtrosAuxiliaresAtivos } from "@/lib/inbox/filtros-ativos";

const ATTENDANT = "bf49a9c8-9fbd-448c-8a94-4db4b14b7219";

describe("filter by attendant — counts mirror the list", () => {
  it("a user id enters as equality in assigned_to_user_id", () => {
    const filters = filtrosAuxiliaresDaContagem(new URLSearchParams({ assigned_to: ATTENDANT }));
    expect(filters).toContainEqual(["assigned_to_user_id", ATTENDANT]);
  });

  it("together with the other auxiliary filters", () => {
    const filters = filtrosAuxiliaresDaContagem(
      new URLSearchParams({ assigned_to: ATTENDANT, channel_session_id: "canal-1" }),
    );
    expect(filters).toContainEqual(["channel_session_id", "canal-1"]);
    expect(filters).toContainEqual(["assigned_to_user_id", ATTENDANT]);
  });

  it("value that is not a user id (me, unassigned, trash) does not become a column filter", () => {
    for (const v of ["me", "unassigned", "'; drop table x; --", ""]) {
      expect(
        filtrosAuxiliaresDaContagem(new URLSearchParams({ assigned_to: v })).some(
          ([column]) => column === "assigned_to_user_id",
        ),
      ).toBe(false);
    }
  });

  it("Without a chosen attendant nothing changes", () => {
    expect(filtrosAuxiliaresDaContagem(new URLSearchParams())).toEqual([]);
  });
});

describe("filter by attendant — the My tab continues to be just mine", () => {
  it("the My tab has assigned_to=me, which beats any choice", () => {
    expect(tabToFilter("mine").assigned_to).toBe("me");
  });

  it("the other tabs do not require an attendant: the manager's choice is what matters", () => {
    for (const tab of ["all", "closed", "archived", "unassigned", "ai"] as const) {
      expect(tabToFilter(tab).assigned_to).toBeUndefined();
    }
  });
});

describe("filter by attendant — empty list says there is a filter on", () => {
  it("the chosen attendant is named, and the empty list becomes 'empty by filter'", () => {
    expect(filtrosAuxiliaresAtivos({ assigned_to: ATTENDANT } as ConversationsFilters)).toEqual(["Agent"]);
  });

  it("the My tab (`me`) is not a filter connected above the tab", () => {
    expect(filtrosAuxiliaresAtivos({ assigned_to: "me" } as ConversationsFilters)).toEqual([]);
  });
});
