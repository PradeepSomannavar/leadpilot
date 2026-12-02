import { expect, it, vi, beforeEach } from "vitest";
import { act, render, screen } from "@testing-library/react";
import userEvent from "@testing-library/user-event";
import { MessageBubble, colunasDoSeletorDeReacao } from "./MessageBubble";
import type { Message } from "@/lib/types/messaging";

vi.mock("@emoji-mart/react", () => ({
  default: ({ onEmojiSelect }: { onEmojiSelect: (e: { native: string }) => void }) =>
    <button type="button" onClick={() => onEmojiSelect({ native: "🤩" })}>Escolher 🤩</button>,
}));

const message = {
  id: "m1", type: "text", body: "Olá", direction: "inbound", status: "sent",
  sent_at: "2026-09-08T12:00:00Z", created_at: "2026-09-08T12:00:00Z",
  sent_via: "external_device", metadata: {},
} as Message;

beforeEach(() => localStorage.clear());

it("Shows the five most used before the modal and updates after reacting", async () => {
  const user = userEvent.setup();
  const onReact = vi.fn(async () => undefined);
  const { unmount } = render(<MessageBubble message={message} onReagir={onReact} />);
  await user.click(screen.getByRole("button", { name: "Message options" }));
  expect(screen.getAllByRole("menuitem", { name: /^React with / })).toHaveLength(5);
  await user.click(screen.getByRole("menuitem", { name: "More emojis" }));
  await user.click(await screen.findByRole("button", { name: "Escolher 🤩" }));
  unmount();
  render(<MessageBubble message={message} onReagir={onReact} />);
  await user.click(screen.getByRole("button", { name: "Message options" }));
  expect(screen.getAllByRole("menuitem", { name: /^React with / })[0]).toHaveAccessibleName("React with 🤩");
});

it("Opens the full selector and displays emoji only after server confirmation", async () => {
  const user = userEvent.setup();
  let confirm!: () => void;
  const onReactLocal = vi.fn(() => new Promise<void>((resolve) => { confirm = resolve; }));
  const { rerender } = render(<MessageBubble message={message} onReagir={onReactLocal} />);
  await user.click(screen.getByRole("button", { name: "Message options" }));
  expect(screen.getAllByRole("menuitem", { name: /^React with / })).toHaveLength(5);
  await user.click(screen.getByRole("menuitem", { name: "More emojis" }));
  expect(screen.getByRole("dialog", { name: "Choose a reaction" })).toBeInTheDocument();
  await user.click(await screen.findByRole("button", { name: "Escolher 🤩" }));
  expect(onReactLocal).toHaveBeenCalledWith("🤩");
  expect(screen.queryByRole("dialog", { name: "Choose a reaction" })).not.toBeInTheDocument();
  expect(screen.queryByTestId("message-reactions")).not.toBeInTheDocument();
  await act(async () => { confirm(); });
  rerender(<MessageBubble message={message} onReagir={onReactLocal} reacoes={[{ emoji: "🤩", direction: "outbound" }]} />);
  expect(screen.getByTestId("message-reactions")).toHaveTextContent("🤩");
});

it("The reaction selector fits the modal on narrow screens and has 9 columns on wide screens", () => {
  for (const window of [320, 360, 375, 390, 414, 640, 1280]) {
    const columns = colunasDoSeletorDeReacao(window);
    expect(columns * 36 + 28, `janela ${window}px`).toBeLessThanOrEqual(window - 58);
  }
  expect(colunasDoSeletorDeReacao(375)).toBe(8);
  expect(colunasDoSeletorDeReacao(1280)).toBe(9);
});
