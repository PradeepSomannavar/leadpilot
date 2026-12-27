import { render, screen, waitFor, within } from "@testing-library/react";
import userEvent from "@testing-library/user-event";
import { useCallback, useState } from "react";
import { describe, expect, it, vi } from "vitest";

import { InboxKeyboardShortcuts } from "./InboxKeyboardShortcuts";

function renderShortcuts(
  overrides: Partial<React.ComponentProps<typeof InboxKeyboardShortcuts>> = {},
) {
  const onClose = vi.fn();
  const props: React.ComponentProps<typeof InboxKeyboardShortcuts> = {
    visibleIds: ["c1"],
    selectedId: "c1",
    onSelect: vi.fn(),
    onFocusReply: vi.fn(),
    onClaim: vi.fn(),
    onClose,
    onToggleHelp: vi.fn(),
    ...overrides,
  };
  render(<InboxKeyboardShortcuts {...props} />);
  return { onClose };
}

describe("Keyboard shortcut 'e' — close conversation", () => {
  it("Pressing 'e' opens confirmation and closes only after clicking inside it", async () => {
    const user = userEvent.setup();
    const { onClose } = renderShortcuts();

    await user.keyboard("e");

    const dialog = await screen.findByRole("alertdialog");
    expect(within(dialog).getByText("Close conversation?")).toBeTruthy();
    expect(onClose).not.toHaveBeenCalled();

    await user.click(within(dialog).getByRole("button", { name: "Cancel" }));
    await waitFor(() => expect(screen.queryByRole("alertdialog")).toBeNull());
    expect(onClose).not.toHaveBeenCalled();

    await user.keyboard("e");
    const dialogo2 = await screen.findByRole("alertdialog");
    await user.click(within(dialogo2).getByRole("button", { name: "Close" }));

    await waitFor(() => expect(onClose).toHaveBeenCalledTimes(1));
  });

  it("With shortcuts disabled, 'e' opens no confirmation", async () => {
    const user = userEvent.setup();
    renderShortcuts({ enabled: false });

    await user.keyboard("e");

    expect(screen.queryByRole("alertdialog")).toBeNull();
  });

  it("With confirmation open, 'j' does not switch conversations and closing affects the confirmed one", async () => {
    const closed = vi.fn();
    function Inbox() {
      const [sel, setSel] = useState<string | null>("c1");
      const onClose = useCallback(() => {
        if (sel) closed(sel);
      }, [sel]);
      return (
        <InboxKeyboardShortcuts
          visibleIds={["c1", "c2"]}
          selectedId={sel}
          onSelect={setSel}
          onFocusReply={vi.fn()}
          onClaim={vi.fn()}
          onClose={onClose}
          onToggleHelp={vi.fn()}
        />
      );
    }
    const user = userEvent.setup();
    render(<Inbox />);

    await user.keyboard("e");
    const dialogLocal = await screen.findByRole("alertdialog");
    await user.keyboard("j");
    await user.click(within(dialogLocal).getByRole("button", { name: "Close" }));

    await waitFor(() => expect(closed).toHaveBeenCalledTimes(1));
    expect(closed).toHaveBeenCalledWith("c1");
  });
});
