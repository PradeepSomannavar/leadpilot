import { fireEvent, render, screen, waitFor } from "@testing-library/react";
import userEvent from "@testing-library/user-event";
import { QueryClient, QueryClientProvider } from "@tanstack/react-query";
import { afterEach, beforeEach, describe, expect, it, vi } from "vitest";

const push = vi.hoisted(() => vi.fn());
const toastError = vi.hoisted(() => vi.fn());

vi.mock("next/navigation", () => ({ useRouter: () => ({ push }) }));
vi.mock("next/link", () => ({
  default: ({ children, href, ...rest }: { children: React.ReactNode; href: string }) => (
    <a href={href} {...rest}>
      {children}
    </a>
  ),
}));
vi.mock("sonner", () => ({ toast: { error: toastError, success: vi.fn(), info: vi.fn() } }));

import { ConversationSlot } from "./ConversationSlot";

const fetchMock = vi.fn();

const conversation = {
  id: "conv-1",
  preview: "Quero saber o preço",
  last_message_at: "2026-10-01T12:00:00Z",
  unread: 0,
};

function mount(ui: React.ReactElement) {
  const qc = new QueryClient({ defaultOptions: { queries: { retry: false } } });
  return render(<QueryClientProvider client={qc}>{ui}</QueryClientProvider>);
}

beforeEach(() => {
  fetchMock.mockReset();
  push.mockReset();
  toastError.mockReset();
  vi.stubGlobal("fetch", fetchMock);
});

afterEach(() => {
  vi.unstubAllGlobals();
});

describe("Open conversation from a pipeline card (#1993)", () => {
  it("With an already linked conversation, clicking goes to THAT conversation without API calls", async () => {
    mount(
      <ConversationSlot conversa={conversation} contactId="contato-1" phone="+5581999999999" />,
    );

    const link = screen.getByRole("link");
    expect(link).toHaveAttribute("href", "/app/inbox?id=conv-1");

    fireEvent.click(link);
    expect(fetchMock).not.toHaveBeenCalled();
    expect(push).not.toHaveBeenCalled();
    expect(toastError).not.toHaveBeenCalled();
  });

  it("Without a conversation, clicking opens through the existing route, awaits the response and navigates", async () => {
    const user = userEvent.setup();
    let release: (r: unknown) => void = () => {};
    fetchMock.mockReturnValue(
      new Promise((res) => {
        release = res;
      }),
    );

    mount(
      <ConversationSlot conversa={null} contactId="contato-1" phone="+5581999999999" />,
    );

    await user.click(screen.getByRole("button", { name: /Open conversation/ }));

    expect(fetchMock).toHaveBeenCalledTimes(1);
    expect(fetchMock).toHaveBeenCalledWith(
      "/api/v1/conversations/open-with-contact",
      expect.objectContaining({ method: "POST" }),
    );
    const init = fetchMock.mock.calls[0]?.[1] as RequestInit | undefined;
    const bodyLocal = JSON.parse(String(init?.body ?? ""));
    expect(bodyLocal).toEqual({ contact_id: "contato-1", phone_number: "+5581999999999" });

    const during = screen.getByRole("button", { name: /Opening/ });
    expect(during).toBeDisabled();

    release({ ok: true, json: async () => ({ data: { conversation_id: "conv-nova" } }) });
    await waitFor(() => expect(push).toHaveBeenCalledWith("/app/inbox?id=conv-nova"));
    expect(toastError).not.toHaveBeenCalled();
  });

  it("Without a phone, makes no API call and explains the reason in the row", async () => {
    mount(<ConversationSlot conversa={null} contactId="contato-1" phone={null} />);

    const button = screen.getByRole("button", { name: /Open conversation/ });
    expect(button).toBeDisabled();
    expect(screen.getByText(/no phone/)).toBeInTheDocument();
    expect(String(button.getAttribute("title"))).toMatch(/Phone/i);

    fireEvent.click(button);
    expect(fetchMock).not.toHaveBeenCalled();
    expect(push).not.toHaveBeenCalled();
  });

  it("Without a conversation or contact, the row remains empty without growing the card", () => {
    const { container } = render(<ConversationSlot conversa={null} />);
    expect(container).toBeEmptyDOMElement();
  });
});

describe("Last-message time on the card (#3945)", () => {
  it("Shows the time beside the preview with the full date in title", () => {
    const { container } = render(<ConversationSlot conversa={conversation} contactId="contato-1" />);

    const time = container.querySelector("[data-hora-da-mensagem]");
    expect(time).toBeTruthy();
    expect(time).toHaveTextContent("01/10");
    expect(time).toHaveAttribute("title", expect.stringMatching(/01\/10\/2026/));
    expect(screen.getByText("Quero saber o preço")).toBeInTheDocument();
  });

  it("Without `last_message_at`, no time is invented", () => {
    const { container } = render(
      <ConversationSlot conversa={{ ...conversation, last_message_at: null }} contactId="contato-1" />,
    );
    expect(container.querySelector("[data-hora-da-mensagem]")).toBeNull();
    expect(screen.getByText("Quero saber o preço")).toBeInTheDocument();
  });

  it("Time and unread count coexist in the same row", () => {
    const { container } = render(
      <ConversationSlot conversa={{ ...conversation, unread: 3 }} contactId="contato-1" />,
    );
    expect(container.querySelector("[data-hora-da-mensagem]")).toHaveTextContent("01/10");
    expect(screen.getByText("3")).toBeInTheDocument();
    expect(screen.getByLabelText(/3 unread/)).toBeInTheDocument();
  });
});
