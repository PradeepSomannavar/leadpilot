import { fireEvent, render, screen, waitFor } from "@testing-library/react";
import userEvent from "@testing-library/user-event";
import { QueryClient, QueryClientProvider } from "@tanstack/react-query";
import { beforeEach, describe, expect, it, vi } from "vitest";

const uploadResult = {
  storage_path: "org/conv/out-1.jpg",
  media_mime: "image/jpeg",
  media_size_bytes: 3,
  kind: "image" as const,
};
const uploadMock = vi.fn(async () => uploadResult);
const sendMock = vi.fn();

vi.mock("@/hooks/inbox/useUploadMedia", () => ({
  useUploadMedia: () => ({ mutateAsync: uploadMock, isPending: false }),
}));
vi.mock("@/hooks/inbox/useSendMessage", () => ({
  useSendMessage: () => ({ mutate: sendMock, isPending: false }),
}));

import { Composer } from "@/components/inbox/Composer";
import { Button } from "@/components/ui/button";

function renderComposer() {
  const qc = new QueryClient();
  return render(
    <QueryClientProvider client={qc}>
      <Composer conversationId="conv-1" />
    </QueryClientProvider>,
  );
}

describe("Composer + attachments", () => {
  beforeEach(() => {
    uploadMock.mockClear();
    sendMock.mockClear();
  });

  it("Hovering over the attachments icon shows the tip with the label of that icon", async () => {
    const user = userEvent.setup();
    renderComposer();

    expect(screen.queryByRole("tooltip")).not.toBeInTheDocument();

    await user.hover(screen.getByRole("button", { name: /Attach/i }));

    const hint = await screen.findByRole("tooltip", {}, { timeout: 2000 });
    expect(hint).toHaveTextContent("Attach");

    expect(hint).not.toHaveTextContent("Emoji");
  });

  it("the tip does not add a box to the actions line (same height)", () => {
    renderComposer();
    const button = screen.getByRole("button", { name: /Attach/i });
    expect(button.parentElement?.className).toContain("items-end");
    const { getByRole } = render(
      <Button type="button" size="icon" variant="ghost" className="shrink-0" aria-label="referência" />,
    );
    expect(button.className).toBe(getByRole("button", { name: "referência" }).className);

    expect(screen.queryByRole("tooltip")).not.toBeInTheDocument();
  });

  it("Attach button opens the menu with both options", () => {
    renderComposer();
    fireEvent.click(screen.getByRole("button", { name: /Attach/i }));
    expect(screen.getByText("Photos and videos")).toBeInTheDocument();
    expect(screen.getByText("Document")).toBeInTheDocument();
  });

  it("selecting file opens preview and send triggers upload + send with caption", async () => {
    renderComposer();
    fireEvent.click(screen.getByRole("button", { name: /Attach/i }));
    const input = document.querySelector('input[accept^="image"]') as HTMLInputElement;
    const file = new File([new Uint8Array([1, 2, 3])], "foto.jpg", { type: "image/jpeg" });
    fireEvent.change(input, { target: { files: [file] } });

    expect(await screen.findByRole("dialog")).toBeInTheDocument();
    fireEvent.change(screen.getByLabelText(/Caption/i), { target: { value: "olha isso" } });
    fireEvent.click(screen.getByRole("button", { name: /^Send$/i }));

    await waitFor(() => expect(uploadMock).toHaveBeenCalled());
    await waitFor(() =>
      expect(sendMock).toHaveBeenCalledWith(
        expect.objectContaining({
          conversation_id: "conv-1",
          type: "image",
          body: "olha isso",
          media_storage_path: "org/conv/out-1.jpg",
          media_mime: "image/jpeg",
          media_size_bytes: 3,
        }),
        expect.anything(),
      ),
    );
  });

  it("Failed upload keeps the dialog open (without triggering send)", async () => {
    uploadMock.mockRejectedValueOnce(new Error("upload_failed"));
    renderComposer();
    fireEvent.click(screen.getByRole("button", { name: /Attach/i }));
    const input = document.querySelector('input[accept^="image"]') as HTMLInputElement;
    const file = new File([new Uint8Array([1, 2, 3])], "foto.jpg", { type: "image/jpeg" });
    fireEvent.change(input, { target: { files: [file] } });

    expect(await screen.findByRole("dialog")).toBeInTheDocument();
    fireEvent.click(screen.getByRole("button", { name: /^Send$/i }));

    await waitFor(() => expect(uploadMock).toHaveBeenCalled());
    expect(screen.getByRole("dialog")).toBeInTheDocument();
    expect(sendMock).not.toHaveBeenCalled();
  });
});


vi.mock("@/hooks/auth/AuthProvider", () => ({
  usePermission: () => true,

  useActiveOrgCountry: () => null,
}));
