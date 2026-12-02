import { describe, it, expect, vi } from "vitest";
import { fireEvent, render, screen, waitFor } from "@testing-library/react";
import userEvent from "@testing-library/user-event";

import { MessageBubble } from "./MessageBubble";
import type { Message } from "@/lib/types/messaging";
import { ApiError } from "@/lib/api/types";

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
    body: "corpo da mensagem",
    media_url: null,
    media_mime: null,
    media_size_bytes: null,
    media_storage_path: null,
    sent_via: "user",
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

describe("MessageBubble — actions on own messages", () => {
  it("Edits recent text and confirms deletion for everyone", async () => {
    const user = userEvent.setup();
    const onEdit = vi.fn(async () => undefined);
    const onDelete = vi.fn(async () => undefined);
    render(<MessageBubble message={msg({
      external_id: "ABC", sent_by_user_id: "usuario-1", sent_at: new Date().toISOString(),
    })} viewerUserId="usuario-1" onEditar={onEdit} onApagar={onDelete} />);
    await user.click(screen.getByRole("button", { name: "Message options" }));
    await user.click(await screen.findByRole("menuitem", { name: "Edit message" }));
    fireEvent.change(screen.getByRole("textbox", { name: "Edit message" }), { target: { value: "novo texto" } });
    fireEvent.click(screen.getByRole("button", { name: "Save" }));
    await waitFor(() => expect(onEdit).toHaveBeenCalledWith("novo texto"));
    await user.click(screen.getByRole("button", { name: "Message options" }));
    await user.click(await screen.findByRole("menuitem", { name: "Delete for everyone" }));
    expect(screen.getByText("WhatsApp will try to remove this message for the client too.")).toBeInTheDocument();
    fireEvent.click(screen.getAllByRole("button", { name: "Delete for everyone" }).at(-1)!);
    await waitFor(() => expect(onDelete).toHaveBeenCalledOnce());
  });

  it("Hiding in CRM does not promise WhatsApp — the conversation may be Instagram or Facebook", async () => {
    const user = userEvent.setup();
    const onHide = vi.fn(async () => undefined);
    render(<MessageBubble message={msg({ direction: "inbound", sent_via: "external_device" })} onOcultar={onHide} />);
    await user.click(screen.getByRole("button", { name: "Message options" }));
    await user.click(await screen.findByRole("menuitem", { name: "Hide in the CRM" }));
    const notice = screen.getByText(/The message stays in the client's conversation and in the company's record\./);
    expect(notice.textContent).not.toMatch(/whatsapp/i);
    fireEvent.click(screen.getAllByRole("button", { name: "Hide in the CRM" }).at(-1)!);
    await waitFor(() => expect(onHide).toHaveBeenCalledOnce());
  });

  it("Saves with Enter, preserves Shift+Enter and prevents duplicate submission", async () => {
    const user = userEvent.setup();
    const onEditLocal = vi.fn(async () => undefined);
    render(<MessageBubble message={msg({ external_id: "ABC", sent_at: new Date().toISOString() })}
      onEditar={onEditLocal} />);
    await user.click(screen.getByRole("button", { name: "Message options" }));
    await user.click(await screen.findByRole("menuitem", { name: "Edit message" }));
    const field = screen.getByRole("textbox", { name: "Edit message" });
    fireEvent.change(field, { target: { value: "primeira linha\nsegunda linha" } });
    fireEvent.keyDown(field, { key: "Enter", shiftKey: true });
    expect(onEditLocal).not.toHaveBeenCalled();
    fireEvent.keyDown(field, { key: "Enter" });
    fireEvent.keyDown(field, { key: "Enter" });
    await waitFor(() => expect(onEditLocal).toHaveBeenCalledOnce());
    expect(onEditLocal).toHaveBeenCalledWith("primeira linha\nsegunda linha");
  });

  it("Scrolls to controls when editing the last message", async () => {
    const user = userEvent.setup();
    const scrollIntoView = vi.fn();
    const original = HTMLElement.prototype.scrollIntoView;
    HTMLElement.prototype.scrollIntoView = scrollIntoView;
    try {
      render(<MessageBubble message={msg({ external_id: "ABC", sent_at: new Date().toISOString() })}
        onEditar={vi.fn(async () => undefined)} />);
      await user.click(screen.getByRole("button", { name: "Message options" }));
      await user.click(await screen.findByRole("menuitem", { name: "Edit message" }));
      await waitFor(() => expect(scrollIntoView).toHaveBeenCalledWith({
        behavior: "smooth", block: "nearest", inline: "nearest",
      }));
      expect(screen.getByRole("textbox", { name: "Edit message" })).toHaveFocus();
      expect(screen.getByRole("button", { name: "Save" })).toBeInTheDocument();
    } finally {
      HTMLElement.prototype.scrollIntoView = original;
    }
  });

  it("Does not offer editing old messages or deleting received messages", async () => {
    const user = userEvent.setup();
    const onEditLocal2 = vi.fn(async () => undefined);
    const onDeleteLocal = vi.fn(async () => undefined);
    const { rerender } = render(<MessageBubble message={msg({ external_id: "ABC" })}
      onEditar={onEditLocal2} onApagar={onDeleteLocal} />);
    await user.click(screen.getByRole("button", { name: "Message options" }));
    expect(screen.queryByRole("menuitem", { name: "Edit message" })).not.toBeInTheDocument();
    rerender(<MessageBubble message={msg({ external_id: "ABC", direction: "inbound" })}
      onEditar={onEditLocal2} onApagar={onDeleteLocal} />);
    expect(screen.queryByRole("button", { name: "Message options" })).not.toBeInTheDocument();
    expect(screen.queryByRole("menuitem", { name: "Delete for everyone" })).not.toBeInTheDocument();
  });

  it("[DISCRIMINATES] Received media has a download menu item using ?baixar=1", async () => {
    const user = userEvent.setup();
    render(<MessageBubble message={msg({
      direction: "inbound", type: "image", body: null,
      media_mime: "image/jpeg", media_storage_path: "org1/c1/m1.jpg",
    })} />);
    await user.click(screen.getByRole("button", { name: "Message options" }));
    const item = await screen.findByRole("menuitem", { name: "Download" });
    expect(item).toHaveAttribute("href", "/api/v1/messages/m1/media?baixar=1");
  });

  it("Text does not get download, and deleted media does not either", async () => {
    const user = userEvent.setup();
    const { rerender } = render(<MessageBubble message={msg({ external_id: "ABC" })}
      onResponder={vi.fn()} />);
    await user.click(screen.getByRole("button", { name: "Message options" }));
    expect(screen.queryByRole("menuitem", { name: "Download" })).not.toBeInTheDocument();
    await user.keyboard("{Escape}");
    rerender(<MessageBubble message={msg({
      direction: "inbound", type: "image", body: null, media_mime: "image/jpeg",
      media_storage_path: "org1/c1/m1.jpg", revoked_at: "2026-09-08T12:01:00.000Z",
    })} />);
    expect(screen.queryByRole("menuitem", { name: "Download" })).not.toBeInTheDocument();
  });

  it("Deleted by the ATTENDANT: gray, identifies who deleted it and retains visible text only in CRM", () => {
    render(<MessageBubble message={msg({ revoked_at: "2026-09-24T11:00:00Z", body: "valor combinado" })} />);
    expect(screen.getByText("This message was deleted by the agent")).toBeInTheDocument();
    expect(screen.getByText("valor combinado")).toBeInTheDocument();
    expect(screen.getByText("Visible only here in the CRM")).toBeInTheDocument();
    const classes = screen.getByTestId("message-bubble").className;
    expect(classes).toContain("bg-muted/60");
    expect(classes).not.toContain("bg-primary");
  });

  it("Deleted by the CONTACT: gray, identifies who deleted it and does NOT show text", () => {
    render(<MessageBubble message={msg({ direction: "inbound", revoked_at: "2026-09-24T11:00:00Z", body: "texto do cliente" })} />);
    expect(screen.getByText("This message was deleted by the contact")).toBeInTheDocument();
    expect(screen.queryByText("texto do cliente")).not.toBeInTheDocument();
    expect(screen.queryByText("Visible only here in the CRM")).not.toBeInTheDocument();
    expect(screen.getByTestId("message-bubble").className).toContain("bg-muted/60");
  });

  it("Deleted by the CONTACT without retained-text flag: no reveal button", () => {
    render(<MessageBubble message={msg({ direction: "inbound", revoked_at: "2026-09-24T11:00:00Z", body: null })} />);
    expect(screen.getByText("This message was deleted by the contact")).toBeInTheDocument();
    expect(screen.queryByRole("button", { name: "View withheld text" })).not.toBeInTheDocument();
  });

  it("Deleted by the CONTACT with retained-text flag: reveal button appears", () => {
    render(<MessageBubble message={msg({ direction: "inbound", revoked_at: "2026-09-24T11:00:00Z", body: null, texto_retido: true })} />);
    expect(screen.getByRole("button", { name: "View withheld text" })).toBeInTheDocument();
  });

  it("Places the menu inside the bubble without occupying a neighboring column", () => {
    const { container } = render(<MessageBubble message={msg({ external_id: "ABC" })} onApagar={vi.fn(async () => undefined)} />);
    const bubble = screen.getByTestId("message-bubble");
    expect(bubble).toContainElement(screen.getByRole("button", { name: "Message options" }));
    expect(container.firstElementChild?.children).toHaveLength(1);
  });
});

describe("MessageBubble — local hiding of received messages", () => {
  it("Hides body and quote with restoration available to the manager", async () => {
    const user = userEvent.setup();
    const onHideLocal = vi.fn(async () => undefined);
    const onRestore = vi.fn(async () => undefined);
    const received = msg({ direction: "inbound", body: "segredo do cliente" });
    const { rerender } = render(<MessageBubble message={received} onOcultar={onHideLocal} onRestaurar={onRestore} />);
    await user.click(screen.getByRole("button", { name: "Message options" }));
    await user.click(await screen.findByRole("menuitem", { name: "Hide in the CRM" }));
    expect(screen.getByText(/The message stays in the client's conversation and in the company's record\./)).toBeInTheDocument();
    fireEvent.click(screen.getAllByRole("button", { name: "Hide in the CRM" }).at(-1)!);
    await waitFor(() => expect(onHideLocal).toHaveBeenCalledOnce());
    rerender(<MessageBubble message={{ ...received, metadata: { crm_hidden_at: "2026-09-24T12:00:00Z" } }}
      onOcultar={onHideLocal} onRestaurar={onRestore} />);
    expect(screen.queryByText("segredo do cliente")).not.toBeInTheDocument();
    expect(screen.getByText("Message hidden in the CRM")).toBeInTheDocument();
    await user.click(screen.getByRole("button", { name: "Message options" }));
    await user.click(await screen.findByRole("menuitem", { name: "Restore in the CRM" }));
    await waitFor(() => expect(onRestore).toHaveBeenCalledOnce());
  });
});

describe("MessageBubble — source label", () => {
  it("A mobile reply (external_device) shows the mobile label", () => {
    render(<MessageBubble message={msg({ sent_via: "external_device" })} />);
    expect(screen.getByText("Mobile")).toBeInTheDocument();
  });

  it("Automation has its own label — the engine now stores this value (#652)", () => {
    render(<MessageBubble message={msg({ sent_via: "automation" })} />);
    expect(screen.getByText("Automation")).toBeInTheDocument();
  });

  it("Typed in CRM by the READER shows the current-user label", () => {
    render(
      <MessageBubble
        message={msg({ sent_via: "user", sent_by_user_id: "u-eu" })}
        viewerUserId="u-eu"
      />,
    );
    expect(screen.getByText("You")).toBeInTheDocument();
  });

  it("Typed in CRM by a COLLEAGUE shows the attendant label, never current-user", () => {
    render(
      <MessageBubble
        message={msg({ sent_via: "user", sent_by_user_id: "u-colega" })}
        viewerUserId="u-eu"
      />,
    );
    expect(screen.getByText("Agent")).toBeInTheDocument();
    expect(screen.queryByText("You")).not.toBeInTheDocument();
  });

  it("Without a stored sender, sent_by_user_id null shows the attendant label", () => {
    render(<MessageBubble message={msg({ sent_via: "user", sent_by_user_id: null })} />);
    expect(screen.getByText("Agent")).toBeInTheDocument();
    expect(screen.queryByText("You")).not.toBeInTheDocument();
  });

  it("crm, the column DEFAULT, follows the same rule as 'user'", () => {
    render(
      <MessageBubble
        message={msg({ sent_via: "crm", sent_by_user_id: "u-eu" })}
        viewerUserId="u-eu"
      />,
    );
    expect(screen.getByText("You")).toBeInTheDocument();
  });

  it("#4031: a colleague's message shows attendant · first name", () => {
    render(
      <MessageBubble
        message={msg({
          sent_via: "user",
          sent_by_user_id: "u-andreia",
          sent_by_user_name: "Andreia Cristina de Souza",
        })}
        viewerUserId="u-eu"
      />,
    );
    expect(screen.getByText("Agent · Andreia")).toBeInTheDocument();
    expect(screen.queryByText(/Cristina/)).not.toBeInTheDocument();
  });

  it("#4031: two team members in the SAME conversation appear with distinct names", () => {
    const { unmount } = render(
      <MessageBubble
        message={msg({
          id: "m-andreia",
          sent_via: "user",
          sent_by_user_id: "u-andreia",
          sent_by_user_name: "Andreia",
        })}
        viewerUserId="u-eu"
      />,
    );
    expect(screen.getByText("Agent · Andreia")).toBeInTheDocument();
    unmount();
    render(
      <MessageBubble
        message={msg({
          id: "m-thamyres",
          sent_via: "user",
          sent_by_user_id: "u-thamyres",
          sent_by_user_name: "Thamyres",
        })}
        viewerUserId="u-eu"
      />,
    );
    expect(screen.getByText("Agent · Thamyres")).toBeInTheDocument();
  });

  it("#4031: the AUTHOR still sees the current-user label without their own name", () => {
    render(
      <MessageBubble
        message={msg({
          sent_via: "user",
          sent_by_user_id: "u-eu",
          sent_by_user_name: "Marcos Vinicius",
        })}
        viewerUserId="u-eu"
      />,
    );
    expect(screen.getByText("You")).toBeInTheDocument();
    expect(screen.queryByText(/Marcos/)).not.toBeInTheDocument();
  });

  it("#4031: without a name in the payload, an old row or failed lookup shows only the attendant label", () => {
    render(
      <MessageBubble
        message={msg({ sent_via: "user", sent_by_user_id: "u-andreia", sent_by_user_name: null })}
        viewerUserId="u-eu"
      />,
    );
    expect(screen.getByText("Agent")).toBeInTheDocument();
  });

  it("#4031: a blank name falls back to the same attendant label without a dangling separator", () => {
    render(
      <MessageBubble
        message={msg({ sent_via: "user", sent_by_user_id: "u-andreia", sent_by_user_name: "   " })}
        viewerUserId="u-eu"
      />,
    );
    expect(screen.getByText("Agent")).toBeInTheDocument();
    expect(screen.queryByText(/Agent ·\s*$/)).not.toBeInTheDocument();
  });

  it("#4031: null sent_by_user_id with a payload name does NOT become an attendant name", () => {
    render(
      <MessageBubble
        message={msg({ sent_via: "user", sent_by_user_id: null, sent_by_user_name: "Andreia" })}
        viewerUserId="u-eu"
      />,
    );
    expect(screen.getByText("Agent")).toBeInTheDocument();
    expect(screen.queryByText(/Andreia/)).not.toBeInTheDocument();
  });

  it("#4031: a long name does not overflow the bubble — first name plus class truncation", () => {
    render(
      <MessageBubble
        message={msg({
          sent_via: "user",
          sent_by_user_id: "u-longo",
          sent_by_user_name: "Maximiliano Bartholomeu da Conceição Albuquerque Nascimento",
        })}
        viewerUserId="u-eu"
      />,
    );
    const label = screen.getByText("Agent · Maximiliano");
    expect(label).toBeInTheDocument();
    expect(screen.queryByText(/Albuquerque/)).not.toBeInTheDocument();
    expect(label).toHaveClass("truncate");
  });

  it("#4031: a received customer message does NOT get an attendant label even with a payload name", () => {
    render(
      <MessageBubble
        message={msg({
          direction: "inbound",
          sent_via: "user",
          sent_by_user_id: "u-andreia",
          sent_by_user_name: "Andreia",
        })}
      />,
    );
    expect(screen.queryByText(/Agent/)).not.toBeInTheDocument();
    expect(screen.queryByText(/Andreia/)).not.toBeInTheDocument();
  });

  it("#4031: AI still shows its Clara label — naming the team does not remove the machine name", () => {
    render(
      <MessageBubble message={msg({ sent_via: "ai", metadata: { ai_actor_name: "Clara" } })} />,
    );
    expect(screen.getByText("AI · Clara")).toBeInTheDocument();
  });

  it("AI keeps displaying the AI label — behavior preserved", () => {
    render(<MessageBubble message={msg({ sent_via: "ai" })} />);
    expect(screen.getByText("AI")).toBeInTheDocument();
  });

  it("#3649: AI with the stored agent name shows AI · name", () => {
    render(<MessageBubble message={msg({ sent_via: "ai", metadata: { ai_actor_name: " Bia da Locação " } })} />);
    expect(screen.getByText("AI · Bia da Locação")).toBeInTheDocument();
  });

  it("#3649: only `ai_actor_name` counts — metadata nicknames are customer input, not agent names", () => {
    render(
      <MessageBubble
        message={msg({ sent_via: "ai", metadata: { agent_name: "Forjado", ai_agent_name: "Forjado" } })}
      />,
    );
    expect(screen.getByText("AI")).toBeInTheDocument();
    expect(screen.queryByText(/Forjado/)).not.toBeInTheDocument();
  });

  it("An inbound message has no source label", () => {
    render(
      <MessageBubble message={msg({ sent_via: "external_device", direction: "inbound" })} />,
    );
    expect(screen.queryByText("Mobile")).not.toBeInTheDocument();
  });

  it("system gets the system label — the integration replied, not AI", () => {
    render(<MessageBubble message={msg({ sent_via: "system" })} />);
    expect(screen.getByText("System")).toBeInTheDocument();
    expect(screen.queryByText("AI")).not.toBeInTheDocument();
  });

  it("On behalf of (#1613) identifies the PERSON and integration instead of system", () => {
    render(
      <MessageBubble
        message={msg({
          sent_via: "system",
          sent_on_behalf_of_user_id: "pessoa-1",
          metadata: {
            sent_on_behalf: {
              user_id: "pessoa-1",
              user_name: "Fulano da Silva",
              token_name: "ERP Externo",
            },
          },
        })}
      />,
    );
    expect(screen.getByText("Fulano da Silva · via ERP Externo")).toBeInTheDocument();
    expect(screen.queryByText("System")).not.toBeInTheDocument();
  });

  it("On behalf of without a token name does not claim an unknown integration", () => {
    render(
      <MessageBubble
        message={msg({
          sent_via: "system",
          sent_on_behalf_of_user_id: "pessoa-1",
          metadata: { sent_on_behalf: { user_id: "pessoa-1", user_name: "Fulano", token_name: null } },
        })}
      />,
    );
    expect(screen.getByText("Fulano")).toBeInTheDocument();
  });
});

describe("MessageBubble — layout containment and word wrapping (#1451)", () => {
  it("Long text without spaces, such as a PIX key, forces wrap-anywhere and the bubble has min-w-0", () => {
    const pixLong =
      "00020126580014br.gov.bcb.pix0136a1b2c3d4-e5f6-7890-abcd-ef1234567890520400005303986540510.005802BR5913TESTE TESTE6008BRASILIA62070503***6304ABCD";
    const { container } = render(<MessageBubble message={msg({ body: pixLong })} />);

    const p = screen.getByText(pixLong);
    expect(p).toBeInTheDocument();
    expect(p.className).toContain("wrap-anywhere");
    expect(p.className).not.toContain("break-words");

    const bubbleLocal = p.closest(".max-w-\\[75\\%\\]");
    expect(bubbleLocal).not.toBeNull();
    expect(bubbleLocal?.className).toContain("min-w-0");

    const row = container.firstElementChild as HTMLElement;
    expect(row.className).toContain("min-w-0");
  });
});
describe("A location pin shared by the customer", () => {
  it("Becomes a card opening the map instead of a raw link", () => {
    render(
      <MessageBubble
        message={msg({
          direction: "inbound",
          sent_via: "external_device",
          type: "location",
          body: "📍 https://maps.google.com/?q=-25.33,-57.54",
          metadata: { location: { latitude: -25.33, longitude: -57.54 } },
        })}
      />,
    );
    const link = screen.getByRole("link", { name: /Open in map/ });
    expect(link.getAttribute("href")).toBe("https://maps.google.com/?q=-25.33,-57.54");
    expect(link.getAttribute("target")).toBe("_blank");
    expect(screen.queryByText("📍 https://maps.google.com/?q=-25.33,-57.54")).toBeNull();
  });

  it("Without coordinates, the body appears as before", () => {
    render(<MessageBubble message={msg({ direction: "inbound", type: "location", body: "📍 Location" })} />);
    expect(screen.getByText("📍 Location")).toBeTruthy();
    expect(screen.queryByRole("link", { name: /Open in map/ })).toBeNull();
  });
});

it("A shared-contact quote shows the name instead of raw vCard", () => {
  const vcard = "BEGIN:VCARD\nFN:Rafa Baldin\nTEL;type=CELL:+5511999999999\nEND:VCARD";
  render(<MessageBubble message={msg({ body: "Reply" })} citada={msg({ id: "c2", type: "contact", body: vcard })} />);
  expect(screen.getByText("Rafa Baldin")).toBeInTheDocument();
  expect(screen.queryByText(/BEGIN:VCARD/)).toBeNull();
});

describe("MessageBubble — group sender", () => {
  it("A group message shows its sender above the bubble", () => {
    render(
      <MessageBubble
        message={msg({
          direction: "inbound",
          body: "bom dia",
          metadata: { group_sender: { name: "Maria", phone: "+5521999990000", lid: null } },
        })}
      />,
    );
    expect(screen.getByText("Maria · +5521999990000")).toBeInTheDocument();
  });

  it("An individual message shows no sender", () => {
    render(
      <MessageBubble message={msg({ direction: "inbound", body: "bom dia", metadata: {} })} />,
    );
    expect(screen.queryByText(/·/)).toBeNull();
  });

  it("An outbound message shows no group sender even with metadata present", () => {
    render(
      <MessageBubble
        message={msg({
          direction: "outbound",
          body: "bom dia",
          metadata: { group_sender: { name: "Maria", phone: "+5521999990000", lid: null } },
        })}
      />,
    );
    expect(screen.queryByText("Maria · +5521999990000")).toBeNull();
  });
});

describe("MessageBubble — editing by touch (F2)", () => {
  it("Coarse pointer: Enter inserts a newline; Ctrl+Enter saves", async () => {
    vi.stubGlobal(
      "matchMedia",
      (q: string) => ({ matches: q.includes("coarse"), media: q }) as MediaQueryList,
    );
    try {
      const user = userEvent.setup();
      const onEditLocal3 = vi.fn(async () => undefined);
      render(<MessageBubble message={msg({ external_id: "ABC", sent_at: new Date().toISOString() })}
        onEditar={onEditLocal3} />);
      await user.click(screen.getByRole("button", { name: "Message options" }));
      await user.click(await screen.findByRole("menuitem", { name: "Edit message" }));
      const fieldLocal = screen.getByRole("textbox", { name: "Edit message" });
      expect(fieldLocal.className).toContain("text-base");
      fireEvent.change(fieldLocal, { target: { value: "linha" } });
      expect(fireEvent.keyDown(fieldLocal, { key: "Enter" })).toBe(true);
      expect(onEditLocal3).not.toHaveBeenCalled();
      fireEvent.keyDown(fieldLocal, { key: "Enter", ctrlKey: true });
      await waitFor(() => expect(onEditLocal3).toHaveBeenCalledOnce());
    } finally {
      vi.unstubAllGlobals();
    }
  });
});

describe("MessageBubble — failed message", () => {
  const now = () => new Date().toISOString();

  it("States the visible reason and offers retry when nothing was sent", async () => {
    const onResend = vi.fn(async () => undefined);
    render(<MessageBubble message={msg({
      status: "failed", error_code: "storage_sign_failed", sent_by_user_id: "eu", updated_at: now(),
    })} viewerUserId="eu" onReenviar={onResend} />);
    expect(screen.getByTestId("motivo-da-falha")).toHaveTextContent("We couldn't prepare the file for sending.");
    fireEvent.click(screen.getByRole("button", { name: "Try again" }));
    await waitFor(() => expect(onResend).toHaveBeenCalledWith(false));
  });

  it("Raw channel text does not appear in the visible row", () => {
    render(<MessageBubble message={msg({
      status: "failed", error_code: "canal_x_error", error_message: "fetch failed http://servico-interno:3000/api/sendText",
      sent_by_user_id: "eu",
    })} viewerUserId="eu" />);
    expect(screen.getByTestId("motivo-da-falha")).not.toHaveTextContent("http");
    expect(document.body.textContent).not.toContain("http://servico-interno");
  });

  it("The failure tooltip uses the same wording as the row without raw text", async () => {
    render(<MessageBubble message={msg({
      status: "failed", error_code: "channel_session_not_working",
      error_message: "fetch failed http://servico-interno:3000/api/sendText",
    })} />);
    fireEvent.focus(screen.getByText("Failed"));
    const hint = await screen.findByRole("tooltip");
    const phrase = "The chosen number isn't connected right now.";
    expect(hint).toHaveTextContent(phrase);
    expect(screen.getByTestId("motivo-da-falha")).toHaveTextContent(phrase);
    expect(document.body.textContent).not.toContain("servico-interno");
  });

  it("A code without wording plus raw text uses the generic tooltip and row text without the address", async () => {
    render(<MessageBubble message={msg({
      status: "failed", error_code: "canal_x_error",
      error_message: "fetch failed http://servico-interno:3000/api/sendText",
    })} />);
    fireEvent.focus(screen.getByText("Failed"));
    const hintLocal = await screen.findByRole("tooltip");
    expect(hintLocal).toHaveTextContent("This message couldn't be sent.");
    expect(screen.getByTestId("motivo-da-falha")).toHaveTextContent("This message couldn't be sent.");
    expect(document.body.textContent).not.toContain("servico-interno");
  });

  it.each([
    ["pre_go_live", "Automatic sending blocked by the channel's test mode."],
    ["org_suspensa", "Automatic sending blocked: the organization is suspended."],
    ["channel_archived", "This number was removed from the Connections Center."],
  ])("Our wording saved during sending (%s) appears in the tooltip and row", async (error_code, phraseLocal) => {
    render(<MessageBubble message={msg({ status: "failed", error_code, error_message: phraseLocal })} />);
    fireEvent.focus(screen.getByText("Failed"));
    expect(await screen.findByRole("tooltip")).toHaveTextContent(phraseLocal);
    expect(screen.getByTestId("motivo-da-falha")).toHaveTextContent(phraseLocal);
    expect(document.body.textContent).not.toContain("automation");
  });

  it("A code without wording falls back to generic text", () => {
    render(<MessageBubble message={msg({ status: "failed", error_code: "codigo_novo" })} />);
    expect(screen.getByTestId("motivo-da-falha")).toHaveTextContent("This message couldn't be sent.");
  });

  it("When delivery may have occurred, clicking opens confirmation before resending", async () => {
    const onResendLocal = vi.fn(async () => undefined);
    render(<MessageBubble message={msg({
      status: "failed", error_code: "send_timeout", sent_by_user_id: "eu",
    })} viewerUserId="eu" onReenviar={onResendLocal} />);
    fireEvent.click(screen.getByRole("button", { name: "Try again" }));
    expect(await screen.findByText(/Check the customer's WhatsApp before sending it again\./)).toBeInTheDocument();
    expect(onResendLocal).not.toHaveBeenCalled();
    fireEvent.click(screen.getByRole("button", { name: "Send again" }));
    await waitFor(() => expect(onResendLocal).toHaveBeenCalledWith(true));
  });

  it("A person's message stopped without connection says it was NOT sent and offers retry", () => {
    render(<MessageBubble message={msg({
      status: "queued", sent_via: "user", sent_by_user_id: "eu", updated_at: now(),
      metadata: { queued_reason: "channel_session_not_working" },
    })} viewerUserId="eu" onReenviar={vi.fn(async () => undefined)} />);
    expect(screen.getByText("Not sent — no connection")).toBeInTheDocument();
    expect(screen.queryByText("Waiting for connection")).toBeNull();
    expect(screen.getByRole("button", { name: "Try again" })).toBeInTheDocument();
  });

  it("AI stopped without connection shows waiting-for-connection; ordinary sending does not", () => {
    const { unmount } = render(<MessageBubble message={msg({
      status: "queued", sent_via: "ai", metadata: { queued_reason: "channel_session_not_working" },
    })} />);
    expect(screen.getByText("Waiting for connection")).toBeInTheDocument();
    unmount();
    render(<MessageBubble message={msg({ status: "queued", metadata: { _optimistic: true }, updated_at: now() })}
      viewerUserId="eu" onReenviar={vi.fn(async () => undefined)} />);
    expect(screen.queryByText("Waiting for connection")).toBeNull();
    expect(screen.queryByRole("button", { name: "Try again" })).toBeNull();
  });

  it("If the route requires confirmation where the bubble saw nothing sent, confirmation opens", async () => {
    const onResendLocal2 = vi.fn(async () => {
      throw new ApiError(409, "confirmacao_necessaria", undefined, "r", "Confirm before sending again.");
    });
    render(<MessageBubble message={msg({
      status: "failed", error_code: "storage_sign_failed", sent_by_user_id: "eu",
    })} viewerUserId="eu" onReenviar={onResendLocal2} />);
    fireEvent.click(screen.getByRole("button", { name: "Try again" }));
    expect(await screen.findByText(/Check the customer's WhatsApp before sending it again\./)).toBeInTheDocument();
    expect(onResendLocal2).toHaveBeenCalledWith(false);
  });

  it("A failed AI message has no button", () => {
    render(<MessageBubble message={msg({ status: "failed", error_code: "channel_disabled", sent_via: "ai" })}
      viewerUserId="eu" onReenviar={vi.fn(async () => undefined)} podeReenviarDeOutros />);
    expect(screen.getByTestId("motivo-da-falha")).toBeInTheDocument();
    expect(screen.queryByRole("button", { name: "Try again" })).toBeNull();
  });

  it("Without a resend handler, as in super-admin reading, no button appears", () => {
    render(<MessageBubble message={msg({ status: "failed", error_code: "channel_disabled", sent_by_user_id: "eu" })} viewerUserId="eu" />);
    expect(screen.queryByRole("button", { name: "Try again" })).toBeNull();
  });
});

describe("MessageBubble — group mentions (#3566)", () => {
  it("A mention of a CRM contact appears with the NAME", () => {
    render(
      <MessageBubble
        message={msg({
          direction: "inbound",
          body: "oi @75235009282237, pode vir?",
          metadata: { mentions: [{ lid: "75235009282237", phone: null, name: "Maria Exemplo" }] },
        })}
      />,
    );
    expect(screen.getByText("oi @Maria Exemplo, pode vir?")).toBeInTheDocument();
    expect(screen.queryByText(/75235009282237/)).toBeNull();
  });

  it("An unknown mention keeps the number — today's behavior", () => {
    render(
      <MessageBubble
        message={msg({
          direction: "inbound",
          body: "oi @99887766554433",
          metadata: { mentions: [{ lid: "99887766554433", phone: null, name: null }] },
        })}
      />,
    );
    expect(screen.getByText("oi @99887766554433")).toBeInTheDocument();
  });

  it("Two mentions in the same text each display their own name", () => {
    render(
      <MessageBubble
        message={msg({
          direction: "inbound",
          body: "@11111111111111 e @22222222222222 e @11111111111111",
          metadata: {
            mentions: [
              { lid: "11111111111111", phone: null, name: "João" },
              { lid: "22222222222222", phone: null, name: "João Pedro" },
            ],
          },
        })}
      />,
    );
    expect(screen.getByText("@João e @João Pedro e @João")).toBeInTheDocument();
  });

  it("CONTROL: a message without mentions is displayed byte-for-byte unchanged", () => {
    render(<MessageBubble message={msg({ direction: "inbound", body: "bom dia, grupo", metadata: {} })} />);
    expect(screen.getByText("bom dia, grupo")).toBeInTheDocument();
  });
});

describe("Message sent through a template", () => {
  it("⭐ Shows the badge with template name and buttons in order", () => {
    render(
      <MessageBubble
        message={msg({
          type: "template",
          template_name: "confirmacao_de_entrega",
          body: "Olá! Seu pedido sai hoje.",
          metadata: { template_buttons: ["Sim, confirmo", "Quero mudar algo"] },
        })}
      />,
    );
    expect(screen.getByTestId("selo-do-modelo").textContent).toBe("WhatsApp template · confirmacao_de_entrega");
    const options = screen.getByRole("list", { name: "Options sent to the customer" });
    expect(Array.from(options.querySelectorAll("li")).map((li) => li.textContent)).toEqual([
      "Sim, confirmo",
      "Quero mudar algo",
    ]);
    expect(screen.getByText("Olá! Seu pedido sai hoje.")).toBeTruthy();
  });

  it("A template without stored buttons from old sending shows the badge but no list", () => {
    render(<MessageBubble message={msg({ type: "template", template_name: "lembrete", metadata: {} })} />);
    expect(screen.getByTestId("selo-do-modelo")).toBeTruthy();
    expect(screen.queryByRole("list", { name: "Options sent to the customer" })).toBeNull();
  });

  it("Ordinary text gets no badge or options even with metadata buttons", () => {
    render(<MessageBubble message={msg({ metadata: { template_buttons: ["X"] } })} />);
    expect(screen.queryByTestId("selo-do-modelo")).toBeNull();
    expect(screen.queryByRole("list", { name: "Options sent to the customer" })).toBeNull();
  });
});
