import { fireEvent, render, screen } from "@testing-library/react";
import { describe, expect, it, vi } from "vitest";
import "@testing-library/jest-dom/vitest";

import {
  TriggerEditor,
  type TriggerValue,
} from "@/app/app/ai/agents/[id]/_components/TriggerEditor";

const WITHOUT_SCHEDULE: TriggerValue = {
  events: ["message"],
  filters: { ignore_groups: true, ignore_self: true, keyword_regex: null, business_hours: null },
  concurrency: "one_per_conversation",
};


function callSchedule(organizationTimezone?: string): TriggerValue {
  const onChange = vi.fn();
  render(
    <TriggerEditor
      value={WITHOUT_SCHEDULE}
      onChange={onChange}
      organizationTimezone={organizationTimezone}
    />,
  );
  fireEvent.click(screen.getByLabelText("Only respond during business hours"));
  expect(onChange).toHaveBeenCalledTimes(1);
  return onChange.mock.calls[0]![0] as TriggerValue;
}

describe("agent trigger: business time zone", () => {
  it("born at the heart of the organization", () => {
    const emitted = callSchedule("America/Mexico_City");
    expect(emitted.filters.business_hours?.timezone).toBe("America/Mexico_City");
  });

  it("without a spindle in the organization, falls in São Paulo", () => {
    const emitted = callSchedule(undefined);
    expect(emitted.filters.business_hours?.timezone).toBe("America/Sao_Paulo");
  });
});
