import { describe, expect, it } from "vitest";

import { listConversationsQuerySchema } from "@/lib/schemas";
import { MIN_SEARCH_LENGTH } from "@/lib/inbox/termo-de-busca";

describe("the search does not go to the bank with 1 character", () => {
  it("CONTROL: 2-character term is accepted", () => {
    const r = listConversationsQuerySchema.safeParse({ search: "an" });
    expect(r.success).toBe(true);
    if (r.success) expect(r.data.search).toBe("an");
  });

  it("1 character term is REFUSED", () => {
    expect(listConversationsQuerySchema.safeParse({ search: "a" }).success).toBe(false);
  });

  it("surrounding space does not count as a character", () => {
    expect(listConversationsQuerySchema.safeParse({ search: " a " }).success).toBe(false);
  });

  it("the term arrives at the handler already trimmed", () => {
    const r = listConversationsQuerySchema.safeParse({ search: "  ana  " });
    expect(r.success).toBe(true);
    if (r.success) expect(r.data.search).toBe("ana");
  });

  it("the schema exactly honors the PISO_DA_BUSCA that the screen reads", () => {
    const short = "a".repeat(MIN_SEARCH_LENGTH - 1);
    const exactly = "a".repeat(MIN_SEARCH_LENGTH);
    expect(listConversationsQuerySchema.safeParse({ search: short }).success).toBe(false);
    expect(listConversationsQuerySchema.safeParse({ search: exactly }).success).toBe(true);
  });
});
