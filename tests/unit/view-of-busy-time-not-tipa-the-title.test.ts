import { describe, expectTypeOf, it } from "vitest";

import type { Database } from "@/lib/database.types";

type RowOfView = Database["public"]["Views"]["calendar_selected_external_events"]["Row"];
type RowOfTable = Database["public"]["Tables"]["calendar_external_events"]["Row"];

describe("the type of Google occupancy view", () => {
  it("doesn't have `title` — asking for it must fail typecheck, not in production", () => {
    expectTypeOf<RowOfView>().not.toHaveProperty("title");
  });

  it("continues with the occupation that the screen reads (control: the type did not become empty)", () => {
    expectTypeOf<RowOfView>().toHaveProperty("starts_at").toEqualTypeOf<string | null>();
    expectTypeOf<RowOfView>().toHaveProperty("ends_at").toEqualTypeOf<string | null>();
    expectTypeOf<RowOfView>().toHaveProperty("status");
    expectTypeOf<RowOfView>().toHaveProperty("transparency");
    expectTypeOf<RowOfView>().toHaveProperty("connection_id");
  });

  it("the mirror table still has the `title` column — service_role keeps SELECT/UPDATE on it, and the synchronizer writes it null", () => {
    expectTypeOf<RowOfTable>().toHaveProperty("title");
  });
});
