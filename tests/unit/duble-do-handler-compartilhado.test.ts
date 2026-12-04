import { describe, expect, it } from "vitest";

import { criarDubleDoHandler } from "@/tests/helpers/duble-do-handler";

describe("shared double of sendMessageHandler", () => {
  it("accepts unlimited filters, is awaitable and registers patch + tenant filters", async () => {
    const { supabase, capturas } = criarDubleDoHandler({ conversation: { id: "conv-1" } });

    const result = await supabase
      .from("contacts")
      .update({ last_activity_at: "2026-09-17T00:00:00.000Z" })
      .eq("id", "contact-1")
      .eq("organization_id", "org-1")
      .eq("future_guard", true);

    expect(result.error).toBeNull();
    expect(capturas.patches.contacts).toEqual([
      { last_activity_at: "2026-09-17T00:00:00.000Z" },
    ]);
    expect(capturas.filtros.contacts).toEqual([
      { coluna: "id", valor: "contact-1" },
      { coluna: "organization_id", valor: "org-1" },
      { coluna: "future_guard", valor: true },
    ]);
  });

  it("records conversation updates without imposing a number of filters", async () => {
    const { supabase, capturas } = criarDubleDoHandler({ conversation: { id: "conv-1" } });

    const result = await supabase
      .from("conversations")
      .update({ unread_count_for_assignee: 0 })
      .eq("id", "conv-1")
      .eq("organization_id", "org-1");

    expect(result.error).toBeNull();
    expect(capturas.patches.conversations).toEqual([{ unread_count_for_assignee: 0 }]);
    expect(capturas.filtros.conversations).toHaveLength(2);
  });

  it("records the organizations select in its own capture, not in the conversation's", async () => {
    const { supabase, capturas } = criarDubleDoHandler({ conversation: { id: "conv-1" } });

    await supabase.from("organizations").select("settings").eq("id", "org-1").maybeSingle();

    expect(capturas.selects.organizations).toEqual(["settings"]);
    expect(capturas.selects.conversations).toEqual([]);
  });
});
