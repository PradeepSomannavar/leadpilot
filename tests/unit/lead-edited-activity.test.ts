import { describe, expect, it } from "vitest";

import { readableList, ACTIVITY_LABELS, activityLabel } from "@/lib/leads/activity-vocabulary";

describe("human editing on the timeline", () => {
  it("the type has a label in Portuguese, not the machine name", () => {
    expect(ACTIVITY_LABELS.lead_edited).toBe("Deal data changed");
    expect(activityLabel("lead_edited")).not.toBe("lead_edited");
  });

  it("the reason tells WHICH fields changed", () => {


    expect(readableList(["value_cents"])).toBe("o valor");
    expect(readableList(["title", "value_cents"])).toBe("the title e o valor");
    expect(readableList(["title", "tags", "owner_user_id"])).toBe(
      "the title, as tags e the person responsible",
    );
  });

  it("unknown field appears by raw name instead of disappearing", () => {
    expect(readableList(["campo_novo"])).toBe("campo_novo");
    expect(readableList(["title", "campo_novo"])).toBe("the title e campo_novo");
  });

  it("empty list does not become broken sentence", () => {
    expect(readableList([])).toBe("nada");
  });

  it("no human-readable name is the same as the column name", () => {
    for (const column of [
      "title",
      "description",
      "value_cents",
      "owner_user_id",
      "expected_close_date",
      "tags",
    ]) {
      expect(readableList([column])).not.toBe(column);
    }
  });
});
