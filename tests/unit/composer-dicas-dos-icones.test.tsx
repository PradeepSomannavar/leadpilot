import { render, screen, waitFor } from "@testing-library/react";
import userEvent from "@testing-library/user-event";
import { QueryClient, QueryClientProvider } from "@tanstack/react-query";
import { beforeEach, describe, expect, it, vi } from "vitest";



vi.mock("@emoji-mart/react", () => ({ default: () => <div>picker-fake</div> }));
vi.mock("@emoji-mart/data", () => ({ default: {} }));

const postMock = vi.fn();
vi.mock("@/lib/api/client", () => ({
  apiClient: { post: (...args: unknown[]) => postMock(...args) },
}));
vi.mock("@/components/feedback/ApiErrorToast", () => ({ showApiError: vi.fn() }));

import { AttachMenu } from "@/components/inbox/composer/AttachMenu";
import { DraftReplyButton } from "@/components/inbox/composer/DraftReplyButton";
import { EmojiButton } from "@/components/inbox/composer/EmojiButton";
import { Button } from "@/components/ui/button";
import { Composer } from "@/components/inbox/Composer";


vi.mock("@/hooks/inbox/useUploadMedia", () => ({
  useUploadMedia: () => ({ mutateAsync: vi.fn(), isPending: false }),
}));
vi.mock("@/hooks/inbox/useSendMessage", () => ({
  useSendMessage: () => ({ mutate: vi.fn(), isPending: false }),
}));
vi.mock("@/hooks/auth/AuthProvider", () => ({
  usePermission: () => true,
  useActiveOrgCountry: () => null,
}));

const wrap = (ui: React.ReactNode) => (
  <QueryClientProvider client={new QueryClient()}>{ui}</QueryClientProvider>
);

function applyLayout(el: Element, r: { top: number; left: number; width: number; height: number }) {
  vi.spyOn(el as HTMLElement, "getBoundingClientRect").mockReturnValue({
    x: r.left,
    y: r.top,
    top: r.top,
    left: r.left,
    right: r.left + r.width,
    bottom: r.top + r.height,
    width: r.width,
    height: r.height,
    toJSON: () => ({}),
  } as DOMRect);
}

beforeEach(() => {
  postMock.mockReset();
});


const ICONES = [
  {
    nome: "anexos",
    rotulo: /Attach/i,
    dica: "Attach",

    alheia: "Suggest reply",
    montar: () => <AttachMenu onPick={vi.fn()} />,
  },
  {
    nome: "emoji",
    rotulo: /emoji/i,
    dica: "Emoji",
    alheia: "Attach",
    montar: () => <EmojiButton onPick={vi.fn()} />,
  },
  {
    nome: "Suggest reply",
    rotulo: /Suggest reply/i,
    dica: "Suggest reply",
    alheia: "Attach",
    montar: () => <DraftReplyButton conversationId="conv-1" onDraft={vi.fn()} />,
  },
] as const;

describe.each(ICONES)("$name icon hint (#3268)", ({ rotulo: label, dica: hint, alheia, montar: build }) => {
  it("Hovering the mouse shows the tip and leaving the icon hides it", async () => {
    const user = userEvent.setup();
    render(wrap(build()));

    expect(screen.queryByRole("tooltip")).not.toBeInTheDocument();

    const button = screen.getByRole("button", { name: label });
    applyLayout(button, { top: 100, left: 100, width: 44, height: 44 });
    await user.hover(button);

    const bubble = await screen.findByRole("tooltip", {}, { timeout: 2000 });
    expect(bubble).toHaveTextContent(hint);
    expect(bubble).not.toHaveTextContent(alheia);
    applyLayout(bubble, { top: 50, left: 90, width: 64, height: 40 });

    await user.pointer({ target: document.body, coords: { clientX: 600, clientY: 600 } });
    await waitFor(() => expect(screen.queryByRole("tooltip")).not.toBeInTheDocument());
  });

  it("Focus by KEYBOARD reveals the hint, and losing it hides it", async () => {
    const user = userEvent.setup();
    render(wrap(build()));


    await user.tab();
    const button = screen.getByRole("button", { name: label });
    expect(button).toHaveFocus();

    const bubble = await screen.findByRole("tooltip", {}, { timeout: 2000 });
    expect(bubble).toHaveTextContent(hint);

    await user.tab();
    await waitFor(() => expect(screen.queryByRole("tooltip")).not.toBeInTheDocument());
  });
});

describe("the tip does not change the composer's course of action", () => {
  it("the three triggers follow DIRECT children of the line, with the class from before", () => {
    const qc = new QueryClient();
    render(
      <QueryClientProvider client={qc}>
        <Composer conversationId="conv-1" />
      </QueryClientProvider>,
    );

    const attachments = screen.getByRole("button", { name: /Attach/i });
    const row = attachments.parentElement;


    expect(row?.className).toContain("items-end");
    expect(screen.getByRole("button", { name: /emoji/i }).parentElement).toBe(row);
    expect(screen.getByRole("button", { name: /Suggest reply/i }).parentElement).toBe(row);


    expect(screen.queryByRole("tooltip")).not.toBeInTheDocument();
  });

  it("the 'Suggest answer' button maintains exactly the class of a Button size=\"icon\" without a hint", () => {
    render(wrap(<DraftReplyButton conversationId="conv-1" onDraft={vi.fn()} />));
    const withHint = screen.getByRole("button", { name: /Suggest reply/i });

    const { unmount } = render(
      <Button
        type="button"
        size="icon"
        variant="ghost"
        className="h-9 w-9 shrink-0"
        aria-label="referência"
      />,
    );
    const withoutHint = screen.getByRole("button", { name: "referência" });
    expect(withHint.className).toBe(withoutHint.className);
    unmount();
  });
});
