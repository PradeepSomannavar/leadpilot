import { QueryClient, QueryClientProvider } from "@tanstack/react-query";
import { render, screen, waitFor } from "@testing-library/react";
import userEvent from "@testing-library/user-event";
import { beforeEach, describe, expect, it, vi } from "vitest";

const getMock = vi.fn();
const patchMock = vi.fn();
vi.mock("@/lib/api/client", () => ({
  apiClient: {
    get: (...a: unknown[]) => getMock(...a),
    patch: (...a: unknown[]) => patchMock(...a),
  },
}));
vi.mock("sonner", () => ({ toast: { success: vi.fn(), error: vi.fn(), warning: vi.fn() } }));
vi.mock("@/hooks/i18n/useT", () => ({ useT: () => (s: string) => s }));

import { TriggerConfigControl } from "./TriggerConfigControl";

/** No retry or cache between cases: each case renders the UI from scratch. */
function customer() {
  return new QueryClient({
    defaultOptions: { queries: { retry: false, gcTime: 0, staleTime: 0 } },
  });
}

/** SYNTHETIC identifiers. Fixtures never copy database IDs — see `tests/unit/without-production-identifier.test.ts`. */
const FLOW = "66666666-6666-4666-8666-666666666666";

/** The trigger from the five audited flows: raw silence, with only the threshold. */
const RAW_SILENCE = { kind: "silence", params: { threshold_minutes: 180 } };

function renderForm(triggerConfig: Record<string, unknown> = RAW_SILENCE) {
  return render(
    <QueryClientProvider client={customer()}>
      <TriggerConfigControl flowId={FLOW} triggerConfig={triggerConfig} />
    </QueryClientProvider>,
  );
}

/** Open the trigger panel as a user would by clicking the button. */
async function openPanel(user: ReturnType<typeof userEvent.setup>) {
  await user.click(screen.getByTestId("trigger-config-button"));
  return screen.getByTestId("trigger-config-panel");
}

/** The PATCH body sent by the UI. */
function patchBody(): Record<string, unknown> {
  expect(patchMock).toHaveBeenCalledTimes(1);
  const [, body] = patchMock.mock.calls[0]!;
  return (body as { trigger_config: Record<string, unknown> }).trigger_config;
}

function params(): Record<string, unknown> {
  return patchBody().params as Record<string, unknown>;
}

beforeEach(() => {
  vi.clearAllMocks();
    // The panel reads stages and pipelines for the label. Without a response,
    // the query stays pending forever and the `waitFor` below times out for another reason.
  getMock.mockResolvedValue({ data: [] });
  patchMock.mockResolvedValue({ data: { id: FLOW } });
});

describe("silence trigger · both new controls appear", () => {
  it("the panel shows the repetition limit and the team-reply switch", async () => {
    const user = userEvent.setup();
    renderForm();
    await openPanel(user);

    expect(screen.getByTestId("trigger-max-enrollments")).toBeInTheDocument();
    expect(screen.getByTestId("trigger-exige-resposta")).toBeInTheDocument();
  });

  it("each control has a readable label, not only a test ID", async () => {
    const user = userEvent.setup();
    renderForm();
    await openPanel(user);

    expect(
      screen.getByLabelText("Maximum number of times per contact (optional)"),
    ).toBeInTheDocument();
    expect(
      screen.getByLabelText("Only start if the team has already replied to the customer's last message"),
    ).toBeInTheDocument();
  });

  it("the limit starts at 0 (unlimited) and the switch starts disabled", async () => {
    const user = userEvent.setup();
    renderForm();
    await openPanel(user);

    expect(screen.getByTestId("trigger-max-enrollments")).toHaveValue(0);
    expect(screen.getByTestId("trigger-exige-resposta")).toHaveAttribute(
      "data-state",
      "unchecked",
    );
  });

  it("explains WHY the limit exists — pause only spaces attempts, it does not end them", async () => {
    const user = userEvent.setup();
    renderForm();
    const panel = await openPanel(user);

    expect(panel).toHaveTextContent(/The pause above only spaces out the restarts:/i);
    expect(panel).toHaveTextContent(/someone who never replies keeps receiving the flow after each pause, forever\./i);
  });

  it("the switch text explains that a team message does not reset the count", async () => {
    const user = userEvent.setup();
    renderForm();
    const panel = await openPanel(user);

    expect(panel).toHaveTextContent(/Silence time is counted from the customer's last message, and a team message doesn't reset that count — so someone who wrote and hasn't been helped yet also enters the flow\./i);
    expect(panel).toHaveTextContent(/Turn this on when the flow is for people who went quiet, and not for people waiting for a reply\./i);
  });

  it("neither appears on a non-silence trigger", async () => {
    const user = userEvent.setup();
    renderForm({ kind: "manual" });
    await openPanel(user);

    expect(screen.queryByTestId("trigger-max-enrollments")).not.toBeInTheDocument();
    expect(screen.queryByTestId("trigger-exige-resposta")).not.toBeInTheDocument();
  });
});

describe("silence trigger · what the UI SAVES", () => {
  it("turns a limit of 3 into max_enrollments_por_contato: 3", async () => {
    const user = userEvent.setup();
    renderForm();
    await openPanel(user);

    const limit = screen.getByTestId("trigger-max-enrollments");
    await user.clear(limit);
    await user.type(limit, "3");
    await user.click(screen.getByTestId("trigger-config-save"));

    await waitFor(() => expect(patchMock).toHaveBeenCalled());
    expect(params().max_enrollments_por_contato).toBe(3);
  });

  it("turns an enabled switch into exige_resposta_da_equipe: true", async () => {
    const user = userEvent.setup();
    renderForm();
    await openPanel(user);

    await user.click(screen.getByTestId("trigger-exige-resposta"));
    await user.click(screen.getByTestId("trigger-config-save"));

    await waitFor(() => expect(patchMock).toHaveBeenCalled());
    expect(params().exige_resposta_da_equipe).toBe(true);
  });

  it("omits a ZERO limit from the wire — absence means 'no limit', and 0 would be rejected", async () => {
    const user = userEvent.setup();
    renderForm();
    await openPanel(user);

    // Change only the switch to enable the button without changing the limit.
    await user.click(screen.getByTestId("trigger-exige-resposta"));
    await user.click(screen.getByTestId("trigger-config-save"));

    await waitFor(() => expect(patchMock).toHaveBeenCalled());
    expect(params()).not.toHaveProperty("max_enrollments_por_contato");
  });

  it("omits a DISABLED switch from the wire — preserves the published flow for users who never enabled it", async () => {
    const user = userEvent.setup();
    renderForm();
    await openPanel(user);

    const limit = screen.getByTestId("trigger-max-enrollments");
    await user.clear(limit);
    await user.type(limit, "2");
    await user.click(screen.getByTestId("trigger-config-save"));

    await waitFor(() => expect(patchMock).toHaveBeenCalled());
    expect(params()).not.toHaveProperty("exige_resposta_da_equipe");
  });

  it("saves both together and preserves the existing threshold", async () => {
    const user = userEvent.setup();
    renderForm();
    await openPanel(user);

    const limit = screen.getByTestId("trigger-max-enrollments");
    await user.clear(limit);
    await user.type(limit, "4");
    await user.click(screen.getByTestId("trigger-exige-resposta"));
    await user.click(screen.getByTestId("trigger-config-save"));

    await waitFor(() => expect(patchMock).toHaveBeenCalled());
    expect(patchBody().kind).toBe("silence");
    expect(params()).toMatchObject({
      threshold_minutes: 180,
      max_enrollments_por_contato: 4,
      exige_resposta_da_equipe: true,
    });
  });

  it("repopulates saved values on reopen (nothing is lost in the round trip)", async () => {
    const user = userEvent.setup();
    renderForm({
      kind: "silence",
      params: {
        threshold_minutes: 1440,
        max_enrollments_por_contato: 5,
        exige_resposta_da_equipe: true,
      },
    });
    await openPanel(user);

    expect(screen.getByTestId("trigger-max-enrollments")).toHaveValue(5);
    expect(screen.getByTestId("trigger-exige-resposta")).toHaveAttribute("data-state", "checked");
  });

  it("keeps Save disabled until something changes (no unnecessary trigger rewrites)", async () => {
    const user = userEvent.setup();
    renderForm();
    await openPanel(user);

    expect(screen.getByTestId("trigger-config-save")).toBeDisabled();
    expect(patchMock).not.toHaveBeenCalled();
  });
});
