import * as React from "react";
import { describe, expect, it, vi } from "vitest";
import { fireEvent, render, screen } from "@testing-library/react";

import { ValidadeDaLinha, formatDateOnly } from "@/app/app/ai/memory/_client";

function build(value: string) {
  const onSave = vi.fn();
  render(
    <>
      <label htmlFor="v">Vale até</label>
      <ValidadeDaLinha id="v" valor={value} onSalvar={onSave} />
    </>,
  );
  return { onSalvar: onSave, campo: screen.getByLabelText("Vale até") as HTMLInputElement };
}

describe("ValidadeDaLinha", () => {
  it("typing does not record; leaving the field writes the final value ONCE", () => {
    const { onSalvar: onSave, campo: field } = build("");
    fireEvent.change(field, { target: { value: "0002-11-15" } });
    fireEvent.change(field, { target: { value: "0020-11-15" } });
    fireEvent.change(field, { target: { value: "2026-11-15" } });
    expect(onSave).not.toHaveBeenCalled();
    fireEvent.blur(field);
    expect(onSave).toHaveBeenCalledTimes(1);
    expect(onSave).toHaveBeenCalledWith("2026-11-15");
  });

  it("leaving without changing does not record", () => {
    const { onSalvar: onSave, campo: field } = build("2026-11-01");
    fireEvent.blur(field);
    expect(onSave).not.toHaveBeenCalled();
  });

  it("delete the date and leave the record empty (returns to 'no deadline')", () => {
    const { onSalvar: onSave, campo: field } = build("2026-11-01");
    fireEvent.change(field, { target: { value: "" } });
    fireEvent.blur(field);
    expect(onSave).toHaveBeenCalledWith("");
  });
});

describe("formatDateOnly", () => {
  it("year below 100 does not become 19xx", () => {
    expect(formatDateOnly("0002-11-15", "pt-BR")).not.toContain("1902");
    expect(formatDateOnly("0002-11-15", "pt-BR")).toBe("15/11/2");
  });

  it("calendar day, with no time zone in between", () => {
    expect(formatDateOnly("2026-10-26", "pt-BR")).toBe("26/10/2026");
  });
});
