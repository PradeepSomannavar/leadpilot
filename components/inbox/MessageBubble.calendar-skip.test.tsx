import type { ReactNode } from "react";
import { describe, expect, it, vi } from "vitest";
import { fireEvent, render, screen, waitFor } from "@testing-library/react";

import { MessageBubble } from "./MessageBubble";
import type { Message } from "@/lib/types/messaging";

vi.mock("next/link", () => ({
  default: ({ children, href, className }: { children: ReactNode; href: string; className?: string }) => (
    <a href={href} className={className}>{children}</a>
  ),
}));

const PHRASE_SCHEDULED =
  "The contact has an appointment on the calendar — the flow is set not to send when that happens.";

function msg(over: Partial<Message> = {}): Message {
  return {
    id: "m1",
    organization_id: "org1",
    conversation_id: "c1",
    channel_session_id: "s1",
    contact_id: "ct1",
    external_id: null,
    type: "text",
    direction: "outbound",
    status: "sent",
    ack: null,
    error_code: null,
    error_message: null,
    body: "Lembrete do seu horário",
    media_url: null,
    media_mime: null,
    media_size_bytes: null,
    media_storage_path: null,
    sent_via: "automation",
    sent_by_user_id: null,
    sent_at: "2026-09-08T12:00:00.000Z",
    delivered_at: null,
    read_at: null,
    metadata: {},
    edited_at: null,
    revoked_at: null,
    reply_to_message_id: null,
    created_at: "2026-09-08T12:00:00.000Z",
    ...over,
  };
}

const SKIPPED: Partial<Message> = {
  status: "failed",
  error_code: "compromisso_na_agenda",
  error_message:
    "Não enviada: o contato tem horário marcado e o fluxo está configurado para não enviar.",
  metadata: {
    pulo_da_agenda: { appointment_id: "8f4b1c2d-0000-4000-8000-000000000001", motivo: "agendado", titulo: "Avaliação inicial" },
  },
};

describe("MessageBubble — calendar skip", () => {
  it("A calendar skip gets its own badge, not failure, with reason and appointment", () => {
    render(<MessageBubble message={msg(SKIPPED)} />);

    const badge = screen.getByTestId("selo-pulada-pela-agenda");
    expect(badge).toHaveTextContent("Skipped because of the calendar");
    expect(screen.getByTestId("message-bubble")).not.toHaveClass("border-destructive");
    expect(screen.queryByText("Failed")).toBeNull();
    expect(screen.queryByTestId("motivo-da-falha")).toBeNull();

    const block = screen.getByTestId("pulo-da-agenda");
    expect(block).toHaveTextContent(PHRASE_SCHEDULED);
    expect(block).toHaveTextContent("Appointment: Avaliação inicial");
    expect(block).toHaveTextContent(
      "To send anyway, change the flow's setting or write in the reply field.",
    );
    expect(screen.getByRole("link", { name: "Open appointment" })).toHaveAttribute(
      "href",
      "/app/agenda?compromisso=8f4b1c2d-0000-4000-8000-000000000001",
    );
  });

  it("A skipped message does NOT offer retry, even to users allowed to resend others' messages", () => {
    const onResend = vi.fn(async () => undefined);
    render(
      <MessageBubble
        message={msg({ ...SKIPPED, sent_via: "user", sent_by_user_id: "outro" })}
        viewerUserId="eu"
        podeReenviarDeOutros
        onReenviar={onResend}
      />,
    );

    expect(screen.queryByRole("button", { name: "Try again" })).toBeNull();
    expect(onResend).not.toHaveBeenCalled();
    expect(screen.getByTestId("selo-pulada-pela-agenda")).toHaveTextContent("Skipped because of the calendar");
  });

  it("A real failure still shows failed and the button", async () => {
    const onResendLocal = vi.fn(async () => undefined);
    render(
      <MessageBubble
        message={msg({
          status: "failed",
          error_code: "storage_sign_failed",
          sent_via: "user",
          sent_by_user_id: "eu",
          updated_at: new Date().toISOString(),
        })}
        viewerUserId="eu"
        onReenviar={onResendLocal}
      />,
    );

    expect(screen.queryByTestId("selo-pulada-pela-agenda")).toBeNull();
    expect(screen.queryByTestId("pulo-da-agenda")).toBeNull();
    expect(screen.getByText("Failed")).toBeInTheDocument();
    expect(screen.getByTestId("message-bubble")).toHaveClass("border-destructive");
    expect(screen.getByTestId("motivo-da-falha")).toHaveTextContent(
      "We couldn't prepare the file for sending.",
    );

    fireEvent.click(screen.getByRole("button", { name: "Try again" }));
    await waitFor(() => expect(onResendLocal).toHaveBeenCalledWith(false));
  });

  it("A row predating the snapshot is still a skip: badge and reason without an invented link", () => {
    render(
      <MessageBubble
        message={msg({
          status: "failed",
          error_code: "compromisso_na_agenda",
          error_message:
            "Não enviada: o contato tem horário marcado e o fluxo está configurado para não enviar.",
        })}
      />,
    );

    expect(screen.getByTestId("selo-pulada-pela-agenda")).toHaveTextContent("Skipped because of the calendar");
    expect(screen.getByTestId("pulo-da-agenda")).toHaveTextContent(PHRASE_SCHEDULED);
    expect(screen.queryByRole("link", { name: "Open appointment" })).toBeNull();
    expect(screen.queryByText("Failed")).toBeNull();
  });

  it("The measured reason changes the wording: active service is not a scheduled appointment", () => {
    render(
      <MessageBubble
        message={msg({
          ...SKIPPED,
          metadata: {
            pulo_da_agenda: { appointment_id: "8f4b1c2d-0000-4000-8000-000000000001", motivo: "em_atendimento", titulo: "Avaliação" },
          },
        })}
      />,
    );
    expect(screen.getByTestId("pulo-da-agenda")).toHaveTextContent(
      "The contact is on the calendar right now — the flow is set not to send when that happens.",
    );
  });
});
