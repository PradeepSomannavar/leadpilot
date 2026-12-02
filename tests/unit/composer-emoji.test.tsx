import { fireEvent, render, screen } from "@testing-library/react";
import userEvent from "@testing-library/user-event";
import { describe, expect, it, vi } from "vitest";


vi.mock("@emoji-mart/react", () => ({
  default: ({ onEmojiSelect }: { onEmojiSelect: (e: { native: string }) => void }) => (
    <button type="button" onClick={() => onEmojiSelect({ native: "😀" })}>
      picker-fake
    </button>
  ),
}));
vi.mock("@emoji-mart/data", () => ({ default: {} }));

import { EmojiButton } from "@/components/inbox/composer/EmojiButton";

describe("EmojiButton", () => {


  it("Hovering over the emoji icon shows the tip with the label of that icon", async () => {
    const user = userEvent.setup();
    render(<EmojiButton onPick={vi.fn()} />);
    expect(screen.queryByRole("tooltip")).not.toBeInTheDocument();

    await user.hover(screen.getByRole("button", { name: /emoji/i }));

    const hint = await screen.findByRole("tooltip", {}, { timeout: 2000 });
    expect(hint).toHaveTextContent("Emoji");

    expect(hint).not.toHaveTextContent("Attach");
  });

  it("opens the picker when clicked and propagates the chosen emoji", async () => {
    const onPick = vi.fn();
    render(<EmojiButton onPick={onPick} />);
    fireEvent.click(screen.getByRole("button", { name: /emoji/i }));
    fireEvent.click(await screen.findByText("picker-fake"));
    expect(onPick).toHaveBeenCalledWith("😀");
  });
});
