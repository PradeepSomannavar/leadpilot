import { fireEvent, render, screen } from "@testing-library/react";
import { describe, expect, it, vi } from "vitest";

import type { ConfigOf } from "./shared";
import { WaitForm } from "./WaitForm";

const H = 3_600_000;
  /** A schedule already present in the node, different from the key default — synthetic data. */
const BUSINESS_HOURS = { start: "07:30", end: "17:00", weekdays: [1, 2, 3, 4, 5, 6] };

const horarioDe = (c: ConfigOf<"wait">) => (c.mode === "fixed" ? c.ate_o_horario : undefined);

function renderForm(config: ConfigOf<"wait">) {
  const onChange = vi.fn();
  render(<WaitForm config={config} onChange={onChange} />);
  return { onChange, ultima: () => onChange.mock.calls.at(-1)?.[0] as ConfigOf<"wait"> };
}

describe("WaitForm — wait schedule", () => {
  it("turning the schedule on saves the business-hours default; turning it off drops the key", () => {
    const { ultima: last } = renderForm({ mode: "fixed", duration_ms: 24 * H });
    const key = screen.getByRole("switch", { name: "Only end the wait during business hours" });

    fireEvent.click(key);
    expect(last()).toEqual({
      mode: "fixed",
      duration_ms: 24 * H,
      ate_o_horario: { start: "09:00", end: "18:00", weekdays: [1, 2, 3, 4, 5] },
    });

    fireEvent.click(key);
    expect(last()).toEqual({ mode: "fixed", duration_ms: 24 * H });
  });

  it("edits hours and days of the schedule already present in the node", () => {
    const { ultima: last } = renderForm({ mode: "fixed", duration_ms: 24 * H, ate_o_horario: BUSINESS_HOURS });

    fireEvent.change(screen.getByLabelText("End"), { target: { value: "16:00" } });
    expect(horarioDe(last())).toEqual({ ...BUSINESS_HOURS, end: "16:00" });

    // Saturday (6) is removed; the other days remain.
    fireEvent.click(screen.getByRole("button", { name: "Sat" }));
    expect(horarioDe(last())).toEqual({ start: "07:30", end: "16:00", weekdays: [1, 2, 3, 4, 5] });
  });
});

describe("WaitForm — what the panel does not edit, it preserves", () => {
  it("changing the duration keeps the schedule and the immunity", () => {
    const { ultima: last } = renderForm({ mode: "fixed", duration_ms: 24 * H, immune_to_reply: true, ate_o_horario: BUSINESS_HOURS });

    fireEvent.change(screen.getByLabelText("Duration (minutes)"), { target: { value: "2880" } });

    expect(last()).toEqual({ mode: "fixed", duration_ms: 48 * H, immune_to_reply: true, ate_o_horario: BUSINESS_HOURS });
  });
});
