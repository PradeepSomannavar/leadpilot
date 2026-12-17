import { fireEvent, render, screen } from "@testing-library/react";
import { describe, expect, it, vi } from "vitest";
import "@testing-library/jest-dom/vitest";

import {
  TriggerEditor,
  type TriggerValue,
} from "@/app/app/ai/agents/[id]/_components/TriggerEditor";

const WITH_SCHEDULE: TriggerValue = {
  events: ["message"],
  filters: {
    ignore_groups: true,
    ignore_self: true,
    keyword_regex: null,
    business_hours: {
      timezone: "America/Sao_Paulo",
      start: "08:00",
      end: "18:00",
      weekdays: [1, 2, 3, 4, 5],
    },
  },
  concurrency: "one_per_conversation",
};

describe("agent screen: do not answer on national holidays", () => {
  it("comes off", () => {
    render(<TriggerEditor value={WITH_SCHEDULE} onChange={vi.fn()} />);

    expect(screen.getByLabelText("Don't serve on national holidays")).not.toBeChecked();
  });

  it("Turning on saves the key during opening hours, without touching the rest", () => {
    const onChange = vi.fn();
    render(<TriggerEditor value={WITH_SCHEDULE} onChange={onChange} />);

    fireEvent.click(screen.getByLabelText("Don't serve on national holidays"));

    expect(onChange).toHaveBeenCalledTimes(1);
    const emitted = onChange.mock.calls[0]![0] as TriggerValue;
    expect(emitted.filters.business_hours).toEqual({
      ...WITH_SCHEDULE.filters.business_hours,
      fechado_em_feriado_nacional: true,
    });
  });

  it("without opening hours, the option does not appear", () => {
    render(
      <TriggerEditor
        value={{ ...WITH_SCHEDULE, filters: { ...WITH_SCHEDULE.filters, business_hours: null } }}
        onChange={vi.fn()}
      />,
    );

    expect(screen.queryByLabelText("Don't serve on national holidays")).toBeNull();
  });
});
