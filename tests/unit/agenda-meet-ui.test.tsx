import { cleanup, fireEvent, render, screen, waitFor, within } from "@testing-library/react";
import { QueryClient, QueryClientProvider } from "@tanstack/react-query";
import { afterEach, beforeEach, expect, it, vi } from "vitest";
import { IdiomaProvider } from "@/lib/i18n/IdiomaProvider";
import { MeetDoCompromisso, type MeetingDetail } from "@/components/agenda/MeetDoCompromisso";
import { copyToClipboard } from "@/lib/clipboard";
import { meetingErrors, meetingDeliveryErrors } from "@/lib/agenda/google/meet";
import { translate } from "@/lib/i18n/dicionario";
vi.mock("@/lib/clipboard", () => ({ copyToClipboard: vi.fn() }));
const api = vi.hoisted(() => ({ post: vi.fn() }));
vi.mock("@/lib/api/client", () => ({ apiClient: api }));
vi.mock("@/components/feedback/ApiErrorToast", () => ({ showApiError: vi.fn() }));
let client: QueryClient;
beforeEach(() => {
  vi.clearAllMocks();
  client = new QueryClient({ defaultOptions: { mutations: { retry: false } } });
  api.post.mockResolvedValue({ data: { pending: true } });
});
afterEach(() => {
  cleanup();
  client.clear();
});
const initial: MeetingDetail = {
  state: "pending",
  url: null,
  request_id: "request",
  error: null,
  delivery_state: "none",
  can_manage: true,
  destinations: [{ id: "conversation", label: "Maria · +55 11 99999-9999" }],
};
const show = (meeting: MeetingDetail, locale = "pt-BR") =>
  render(
    <QueryClientProvider client={client}>
      <IdiomaProvider locale={locale}>
        <MeetDoCompromisso
          id="appointment"
          revision="9007199254740993"
          meeting={meeting}
          onSaved={vi.fn()}
        />
      </IdiomaProvider>
    </QueryClientProvider>,
  );
it("pending shows destination and only sets sending after click", async () => {
  show(initial);
  expect(screen.getByText("Creating Google Meet link")).toBeInTheDocument();
  expect(screen.queryByRole("link", { name: "Open meeting" })).not.toBeInTheDocument();
  expect(api.post).not.toHaveBeenCalled();
  fireEvent.click(screen.getByRole("button", { name: "Send when ready" }));
  await waitFor(() =>
    expect(api.post).toHaveBeenCalledWith(
      "/api/v1/agenda/agendamentos/appointment/google/meet/deliver",
      { revision: "9007199254740993", request_id: "request", conversation_id: "conversation" },
    ),
  );
});
it("ready offers usable URL without asserting submission; error offers separate retry", () => {
  const view = show({ ...initial, state: "ready", url: "https://meet.google.com/abc-defg-hij" });
  expect(screen.getByRole("link", { name: "Open meeting" })).toHaveAttribute(
    "href",
    "https://meet.google.com/abc-defg-hij",
  );
  expect(screen.getByText("Link not sent yet.")).toBeInTheDocument();
  view.unmount();
  show({ ...initial, state: "failed", error: "unknown" });
  expect(screen.getByRole("button", { name: "Check the link again" })).toBeInTheDocument();
  expect(screen.getByRole("button", { name: "Send when ready" })).toBeDisabled();
});
it("without conversation, without responsible or canceled does not offer undue effect", () => {
  const view = show({ ...initial, destinations: [] });
  expect(screen.getByRole("button", { name: "Send when ready" })).toBeDisabled();
  view.unmount();
  const next = show({ ...initial, can_manage: false });
  expect(screen.queryByRole("button")).not.toBeInTheDocument();
  next.unmount();
  show({ ...initial, state: "cancelled" });
  expect(screen.queryByRole("button")).not.toBeInTheDocument();
});
it("sent only disables on the current border; same reopened UUID accepts new click", async () => {
  const sent = {
    ...initial,
    state: "ready",
    delivery_state: "sent",
    delivery_conversation_id: "conversation",
  };
  const view = show({ ...sent, delivery_authorization_current: true });
  const resend = screen.getByRole("button", { name: "Send again" });
  expect(resend).toBeEnabled();
  fireEvent.click(resend);
  expect(screen.getByRole("dialog")).toHaveTextContent(/Send again/i);
  expect(api.post).not.toHaveBeenCalled();
  view.unmount();
  show({ ...sent, delivery_authorization_current: false });
  fireEvent.click(screen.getByRole("button", { name: "Send link to client" }));
  await waitFor(() =>
    expect(api.post).toHaveBeenCalledWith(
      expect.stringContaining("/deliver"),
      expect.objectContaining({ conversation_id: "conversation" }),
    ),
  );
});
it("⛔ confirming the resend triggers `resend`, not `deliver`", async () => {
  show({
    ...initial,
    state: "ready",
    delivery_state: "sent",
    delivery_conversation_id: "conversation",
    delivery_authorization_current: true,
  });
  fireEvent.click(screen.getByRole("button", { name: "Send again" }));
  fireEvent.click(within(screen.getByRole("dialog", { name: "Confirm resend" })).getByRole("button", { name: "Send again" }));
  await waitFor(() =>
    expect(api.post).toHaveBeenCalledWith(
      expect.stringContaining("/resend"),
      expect.objectContaining({ conversation_id: "conversation" }),
    ),
  );
});
it("⛔ CONTROL: canceling confirmation does not send anything", () => {


  show({
    ...initial,
    state: "ready",
    delivery_state: "sent",
    delivery_conversation_id: "conversation",
    delivery_authorization_current: true,
  });
  fireEvent.click(screen.getByRole("button", { name: "Send again" }));
  fireEvent.click(screen.getByRole("button", { name: "Cancel" }));
  expect(screen.queryByRole("dialog")).not.toBeInTheDocument();
  expect(api.post).not.toHaveBeenCalled();
});
it("⛔ waiting STILL locked — repeating there would stack order on the way", () => {


  for (const stateLocal of ["waiting_for_link", "queued"]) {
    const view = show({
      ...initial,
      state: "ready",
      delivery_state: stateLocal,
      delivery_conversation_id: "conversation",
      delivery_authorization_current: true,
    });
    expect(screen.getByRole("button", { name: "Sending already authorized" })).toBeDisabled();
    view.unmount();
  }
});
it("⛔ PRESENTIAL appointment offers to send the data, not to mention a link", () => {
  show({ ...initial, location_kind: "in_person", state: "not_requested", delivery_state: "none" });
  expect(screen.getByRole("button", { name: "Send to client" })).toBeEnabled();
  expect(screen.queryByText(/Link not requested yet/i)).not.toBeInTheDocument();
  expect(screen.getByText(/Data not sent yet/i)).toBeInTheDocument();
});
it("⛔ CONTROL: with Meet, the button continues waiting for the link to be ready", () => {


  show({ ...initial, state: "pending", delivery_state: "none" });
  expect(screen.getByRole("button", { name: "Send when ready" })).toBeInTheDocument();
  expect(screen.getByText(/Link not sent yet/i)).toBeInTheDocument();
});
it("blocks explain autonomy versus opt-out without suggesting repeating the same action", () => {
  const view = show({ ...initial, delivery_state: "blocked", delivery_error: "force_human" });
  expect(screen.getByText(/The person in charge can authorize this link with the send button, without turning on AI\./)).toBeInTheDocument();
  view.unmount();
  show({ ...initial, delivery_state: "blocked", delivery_error: "opt_out" });
  expect(screen.getByText(/Sending remains blocked; respect that choice\./)).toBeInTheDocument();
});

it("copy only announces success when the helper confirms and allows you to try again", async () => {
  vi.mocked(copyToClipboard)
    .mockResolvedValueOnce(true)
    .mockResolvedValueOnce(false)
    .mockResolvedValueOnce(true);
  show({ ...initial, state: "ready", url: "https://meet.google.com/abc-defg-hij" });
  fireEvent.click(screen.getByRole("button", { name: "Copy link" }));
  await screen.findByRole("button", { name: "Link copied" });
  expect(copyToClipboard).toHaveBeenCalledWith("https://meet.google.com/abc-defg-hij");
  fireEvent.click(screen.getByRole("button", { name: "Link copied" }));
  await screen.findByRole("alert");
  expect(screen.getByRole("button", { name: "Copy link" })).toBeInTheDocument();
  expect(screen.queryByText("Link copied")).not.toBeInTheDocument();
  fireEvent.click(screen.getByRole("button", { name: "Copy link" }));
  await screen.findByRole("button", { name: "Link copied" });
  expect(screen.queryByRole("alert")).not.toBeInTheDocument();
});

it.each([
  ["not_requested", "Link not requested yet"],
  ["pending", "Creating Google Meet link"],
  ["ready", "Google Meet link ready"],
  ["failed", "Couldn't confirm the link"],
  ["cancelled", "Link request canceled"],
])("state %s appears in Spanish", (state, label) => {
  show({ ...initial, state }, "es");
  expect(screen.getByRole("status")).toHaveTextContent(label);
});



it("actions and copy failure in Spanish do not fall into Portuguese", async () => {
  vi.mocked(copyToClipboard).mockResolvedValue(false);
  show(
    { ...initial, state: "ready", url: "https://meet.google.com/abc-defg-hij", destinations: [] },
    "es",
  );
  expect(screen.getByRole("link", { name: "Open meeting" })).toBeInTheDocument();
  expect(screen.getByLabelText("Conversation that will receive the link")).toBeInTheDocument();
  expect(
    screen.getByText("No open conversation for this contact"),
  ).toBeInTheDocument();
  expect(screen.getByRole("button", { name: "Send link to client" })).toBeDisabled();
  fireEvent.click(screen.getByRole("button", { name: "Copy link" }));
  expect(await screen.findByRole("alert")).toHaveTextContent("Couldn't copy.");
});
