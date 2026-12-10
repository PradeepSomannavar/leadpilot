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

function customer() {
  return new QueryClient({
    defaultOptions: { queries: { retry: false, gcTime: 0, staleTime: 0 } },
  });
}

/** SYNTHETIC identifiers — fixtures never copy IDs from the database. */
const FLOW = "66666666-6666-4666-8666-666666666666";
const APPOINTMENT_TYPE = "77777777-7777-4777-8777-777777777777";

/** The trigger as the previous UI saved it: without `cancel_on_reply`. */
const MISSING_FIELD_ABSENCE = { kind: "appointment_no_show", params: {} };

function renderForm(triggerConfig: Record<string, unknown> = MISSING_FIELD_ABSENCE) {
  return render(
    <QueryClientProvider client={customer()}>
      <TriggerConfigControl flowId={FLOW} triggerConfig={triggerConfig} />
    </QueryClientProvider>,
  );
}

async function openPanel(user: ReturnType<typeof userEvent.setup>) {
  await user.click(screen.getByTestId("trigger-config-button"));
  return screen.getByTestId("trigger-config-panel");
}

/** The `trigger_config` sent by the UI in the PATCH. */
function submittedConfig(): Record<string, unknown> {
  expect(patchMock).toHaveBeenCalledTimes(1);
  const [, body] = patchMock.mock.calls[0]!;
  return (body as { trigger_config: Record<string, unknown> }).trigger_config;
}

beforeEach(() => {
  vi.clearAllMocks();
  getMock.mockImplementation(async (url: string) =>
    String(url).includes("agenda/tipos")
      ? { data: [{ id: APPOINTMENT_TYPE, name: "Avaliação" }] }
      : { data: [] },
  );
  patchMock.mockResolvedValue({ data: { id: FLOW } });
});

describe("missing trigger · switch must be accurate", () => {
  it("appears ENABLED and locked for this trigger", async () => {
    const user = userEvent.setup();
    renderForm();
    await openPanel(user);

    const toggle = screen.getByLabelText("Cancel if the lead replies");
    expect(toggle).toHaveAttribute("data-state", "checked");
    expect(toggle).toBeDisabled();
  });

  it("SAVE persists `cancel_on_reply: true` — the UI state is stored in trigger_config", async () => {
    const user = userEvent.setup();
    renderForm();
    await openPanel(user);

// Change the only editable field in this trigger to enable the button.
    await user.click(screen.getByLabelText("Avaliação"));
    await user.click(screen.getByTestId("trigger-config-save"));

    await waitFor(() => expect(patchMock).toHaveBeenCalled());
    const config = submittedConfig();
    expect(config.kind).toBe("appointment_no_show");
    expect(config.cancel_on_reply).toBe(true);
    expect((config.params as Record<string, unknown>).event_type_ids).toEqual([
      APPOINTMENT_TYPE,
    ]);
  });

  it("preserves the value when re-saving a trigger that ALREADY has it", async () => {
    const user = userEvent.setup();
    renderForm({ kind: "appointment_no_show", params: {}, cancel_on_reply: true });
    await openPanel(user);

    await user.click(screen.getByLabelText("Avaliação"));
    await user.click(screen.getByTestId("trigger-config-save"));

    await waitFor(() => expect(patchMock).toHaveBeenCalled());
    expect(submittedConfig().cancel_on_reply).toBe(true);
  });
});
