import { render, screen, fireEvent, waitFor } from "@testing-library/react";
import { QueryClient, QueryClientProvider } from "@tanstack/react-query";
import { describe, expect, it, vi, beforeEach } from "vitest";

const postMock = vi.fn();
vi.mock("@/lib/api/client", () => ({
  apiClient: { post: (...args: unknown[]) => postMock(...args) },
}));

const showApiErrorMock = vi.fn();
vi.mock("@/components/feedback/ApiErrorToast", () => ({
  showApiError: (...args: unknown[]) => showApiErrorMock(...args),
}));

import { CaseReplyPanel } from "@/app/app/ai/cases/_components/CaseReplyPanel";

function renderWith(status: "awaiting_human" | "awaiting_lead" | "resolved" | "escalated" | "cancelled") {
  const qc = new QueryClient();
  const invalidateSpy = vi.spyOn(qc, "invalidateQueries");
  render(
    <QueryClientProvider client={qc}>
      <CaseReplyPanel caseId="case-1" status={status} />
    </QueryClientProvider>,
  );
  return { invalidateSpy };
}

beforeEach(() => {
  postMock.mockReset();
  showApiErrorMock.mockReset();
});

describe("CaseReplyPanel", () => {
  it("disabled outside of awaiting_human, with visible explanation", () => {
    renderWith("awaiting_lead");

    expect(screen.getByText(/Waiting for the customer to respond — the AI will notify you once it has the information\./i)).toBeInTheDocument();
    expect(screen.getByRole("radio", { name: /Complete/i })).toBeDisabled();
    expect(screen.getByRole("button", { name: "Send" })).toBeDisabled();
    expect(screen.getByPlaceholderText("Write your response for the AI...")).toBeDisabled();
  });

  it("Submit button disabled with empty text even in awaiting_human", () => {
    renderWith("awaiting_human");
    expect(screen.getByRole("button", { name: "Send" })).toBeDisabled();
  });

  it("no action is pre-selected and submission requires choosing one", () => {
    renderWith("awaiting_human");

    for (const radio of screen.getAllByRole("radio")) {
      expect(radio).toHaveAttribute("aria-checked", "false");
    }

    fireEvent.change(screen.getByPlaceholderText("Write your response for the AI..."), {
      target: { value: "Preciso do e-mail do pedido" },
    });
    expect(screen.getByRole("button", { name: "Send" })).toBeDisabled();
    expect(screen.getByText("Choose one of the options above to send.")).toBeInTheDocument();

    fireEvent.click(screen.getByRole("radio", { name: /I need info from the customer/i }));
    expect(screen.getByRole("button", { name: "Send" })).not.toBeDisabled();
  });

  it("send with action need_lead_info calls POST with {action, body} and invalidates the queries", async () => {
    postMock.mockResolvedValue({ data: { status: "awaiting_lead" } });
    const { invalidateSpy } = renderWith("awaiting_human");

    fireEvent.click(screen.getByRole("radio", { name: /I need info from the customer/i }));
    fireEvent.change(screen.getByPlaceholderText("Write your response for the AI..."), {
      target: { value: "Qual seu CPF?" },
    });

    const sendBtn = screen.getByRole("button", { name: "Send" });
    expect(sendBtn).not.toBeDisabled();
    fireEvent.click(sendBtn);

    await waitFor(() =>
      expect(postMock).toHaveBeenCalledWith("/api/v1/ai/cases/case-1/reply", {
        action: "need_lead_info",
        body: "Qual seu CPF?",
      }),
    );
    await waitFor(() => expect(invalidateSpy).toHaveBeenCalled());
  });

  it("error in mutation calls showApiError", async () => {
    postMock.mockRejectedValue(new Error("conflito"));
    renderWith("awaiting_human");

    fireEvent.click(screen.getByRole("radio", { name: /Complete/i }));
    fireEvent.change(screen.getByPlaceholderText("Write your response for the AI..."), {
      target: { value: "Concluído, avisei o cliente." },
    });
    fireEvent.click(screen.getByRole("button", { name: "Send" }));

    await waitFor(() => expect(showApiErrorMock).toHaveBeenCalled());
  });

  it("closing without warning the client calls POST /close with {note} and invalidates the queries", async () => {
    postMock.mockResolvedValue({ data: { status: "cancelled" } });
    const { invalidateSpy } = renderWith("awaiting_human");

    fireEvent.click(screen.getByRole("radio", { name: /Close without notifying the customer/i }));
    fireEvent.change(
      screen.getByPlaceholderText(/why this case no longer needs a reply/i),
      { target: { value: "o cliente comprou em outra loja" } },
    );

    const button = screen.getByRole("button", { name: "Close case" });
    expect(button).not.toBeDisabled();
    fireEvent.click(button);

    await waitFor(() =>
      expect(postMock).toHaveBeenCalledWith("/api/v1/ai/cases/case-1/close", {
        note: "o cliente comprou em outra loja",
      }),
    );

    expect(postMock.mock.calls.some(([url]) => String(url).endsWith("/reply"))).toBe(false);
    await waitFor(() => expect(invalidateSpy).toHaveBeenCalled());
  });

  it("the closing note is mandatory: without text the button is disabled", () => {
    renderWith("awaiting_human");

    fireEvent.click(screen.getByRole("radio", { name: /Close without notifying the customer/i }));
    expect(screen.getByRole("button", { name: "Close case" })).toBeDisabled();

    fireEvent.change(
      screen.getByPlaceholderText(/why this case no longer needs a reply/i),
      { target: { value: "   " } },
    );
    expect(screen.getByRole("button", { name: "Close case" })).toBeDisabled();
  });
});
