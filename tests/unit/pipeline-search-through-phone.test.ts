import { describe, expect, it } from "vitest";

import { applyFilters } from "@/lib/kanban/filters";
import type { Lead } from "@/lib/types/leads";

const card = (id: string, extra: Partial<Lead>): Lead =>
  ({ id, title: "Deal", description: null, status: "open", tags: [], ...extra }) as Lead;

const leads = [
  card("com-telefone", { contact_phone: "+5511999998888" }),
  card("outro", { contact_phone: "+5521333334444" }),
];
const searchLocal = (search: string) => applyFilters(leads, { search }).map((l) => l.id);

describe("applyFilters — phone search", () => {
  it("find by digits written with mask", () => {
    expect(searchLocal("(11) 99999-8888")).toEqual(["com-telefone"]);
  });

  it("find out on the phone how it was recorded", () => {
    expect(searchLocal("+5511999998888")).toEqual(["com-telefone"]);
  });

  it("letter search does not compare by digits", () => {
    expect(searchLocal("Pedido 9")).toEqual([]);
  });
});
