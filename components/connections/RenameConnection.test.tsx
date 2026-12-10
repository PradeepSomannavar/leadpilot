import { fireEvent, render, screen, waitFor } from "@testing-library/react";
import { beforeEach, describe, expect, it, vi } from "vitest";

import { RenameConnection } from "./RenameConnection";

const fetchMock = vi.fn();
beforeEach(() => {
  fetchMock.mockReset();
  fetchMock.mockReturnValue(
    Promise.resolve(new Response(JSON.stringify({ data: {} }), { status: 200 })),
  );
  vi.stubGlobal("fetch", fetchMock);
});

describe("Rename connection", () => {
  it("After typing and canceling, reopening shows the current name, not discarded text", () => {
    render(
      <RenameConnection channelId="c1" currentName="Support" onSaved={() => {}} />,
    );

    fireEvent.click(screen.getByRole("button", { name: "Rename" }));
    const field = screen.getByLabelText("Internal name");
    expect(field).toHaveValue("Support");

    const typed = "X".repeat(95).slice(0, 80);
    fireEvent.change(field, { target: { value: typed } });
    expect(field).toHaveValue(typed);

    fireEvent.click(screen.getByRole("button", { name: "Cancel" }));

    fireEvent.click(screen.getByRole("button", { name: "Rename" }));
    expect(screen.getByLabelText("Internal name")).toHaveValue("Support");
  });

  it("Closing with X and reopening also shows the current name", () => {
    render(
      <RenameConnection
        channelId="c1"
        currentName="WA | Fixo 7906"
        onSaved={() => {}}
      />,
    );

    fireEvent.click(screen.getByRole("button", { name: "Rename" }));
    fireEvent.change(screen.getByLabelText("Internal name"), {
      target: { value: "X".repeat(95) },
    });

    fireEvent.click(screen.getByRole("button", { name: "Close" }));

    fireEvent.click(screen.getByRole("button", { name: "Rename" }));
    expect(screen.getByLabelText("Internal name")).toHaveValue("WA | Fixo 7906");
  });

  it("When the list replaces the current name while the dialog is closed, reopening shows the new name", () => {
    const { rerender } = render(
      <RenameConnection channelId="c1" currentName="Support" onSaved={() => {}} />,
    );

    fireEvent.click(screen.getByRole("button", { name: "Rename" }));
    fireEvent.change(screen.getByLabelText("Internal name"), {
      target: { value: "X".repeat(95) },
    });
    fireEvent.click(screen.getByRole("button", { name: "Cancel" }));

    rerender(
      <RenameConnection channelId="c1" currentName="WA | Fixo 7906" onSaved={() => {}} />,
    );
    fireEvent.click(screen.getByRole("button", { name: "Rename" }));
    expect(screen.getByLabelText("Internal name")).toHaveValue("WA | Fixo 7906");
  });

  it("Saving sends the typed name and closes the dialog", async () => {
    const onSaved = vi.fn();
    render(
      <RenameConnection channelId="c1" currentName="Support" onSaved={onSaved} />,
    );

    fireEvent.click(screen.getByRole("button", { name: "Rename" }));
    fireEvent.change(screen.getByLabelText("Internal name"), {
      target: { value: "WA | Fixo 7906" },
    });
    fireEvent.click(screen.getByRole("button", { name: "Save" }));

    await waitFor(() => expect(onSaved).toHaveBeenCalledTimes(1));
    const call = fetchMock.mock.calls.at(-1);
    expect((call?.[1] as RequestInit).method).toBe("PATCH");
    expect(JSON.parse(String((call?.[1] as RequestInit).body))).toEqual({
      display_name: "WA | Fixo 7906",
    });
    await waitFor(() =>
      expect(screen.queryByRole("button", { name: "Cancel" })).not.toBeInTheDocument(),
    );
  });
});
