import { cleanup, render, screen } from "@testing-library/react";
import userEvent from "@testing-library/user-event";
import { useState } from "react";
import { afterEach, describe, expect, it, vi } from "vitest";

import type { InboxFiltersValue } from "@/components/inbox/InboxFilters";

vi.mock("@/hooks/i18n/useT", () => ({ useT: () => (s: string) => s }));
vi.mock("@/hooks/channels/useChannelSessions", () => ({
  useChannelSessions: () => ({ data: [] }),
  channelLabel: () => "",
}));
vi.mock("@/hooks/auth/AuthProvider", () => ({
  useAuth: () => ({ activeOrg: { orgId: "org-1", role: "admin", visibility_mode: "all" } }),
}));
vi.mock("@/hooks/inbox/useConversationTags", () => ({
  useConversationTagVocabulary: () => ({ data: [] }),
}));
vi.mock("@/hooks/contacts/useContactTagVocabulary", () => ({
  useContactTagVocabulary: () => ({ data: [] }),
}));
vi.mock("@/hooks/inbox/useConversationCounts", () => ({
  useConversationCounts: () => ({ data: undefined }),
}));

const { InboxFilters } = await import("@/components/inbox/InboxFilters");

function Arnes() {
  const [value, setValue] = useState<InboxFiltersValue>({
    tab: "all",
    search: "",
    onlyUnread: false,
  });
  return (
    <>
      <InboxFilters value={value} onChange={setValue} />
      <span data-testid="search-aplicado">{value.search}</span>
      <button onClick={() => setValue((v) => ({ ...v, search: "", onlyUnread: false }))}>
        Limpar filtros
      </button>
    </>
  );
}

afterEach(cleanup);

describe('"Clear filters" and the search field', () => {
  it("the field becomes empty again when the filter is cleaned from the outside", async () => {
    const user = userEvent.setup();
    render(<Arnes />);
    const field = screen.getByLabelText("Search conversations");

    await user.type(field, "zzqqxxnaoexiste");

    await screen.findByText("zzqqxxnaoexiste", {}, { timeout: 2_000 });

    await user.click(screen.getByRole("button", { name: "Limpar filtros" }));

    expect(field, "o termo continuou escrito numa busca que não vale mais").toHaveValue("");
  });

  it("⛔ CONTROL: what is still being typed is NOT run over", async () => {
    const user = userEvent.setup();
    render(<Arnes />);
    const field = screen.getByLabelText("Search conversations");

    await user.type(field, "ab");
    await screen.findByText("ab", {}, { timeout: 2_000 });

    await user.type(field, "c");
    await new Promise((r) => setTimeout(r, 400));

    expect(field, "o conserto reverteu a digitação em curso").toHaveValue("abc");
  });
});
