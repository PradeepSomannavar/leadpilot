import { QueryClient, QueryClientProvider } from "@tanstack/react-query";
import { render, screen, waitFor } from "@testing-library/react";
import userEvent from "@testing-library/user-event";
import { beforeEach, describe, expect, it, vi } from "vitest";

import { SourceDetail } from "@/app/app/webhooks/_components/SourceDetail";
import type { WebhookSourceRow } from "@/hooks/webhooks/useWebhookSources";

const patch = vi.hoisted(() => vi.fn());
const get = vi.hoisted(() => vi.fn());
const toastSuccess = vi.hoisted(() => vi.fn());
const toastError = vi.hoisted(() => vi.fn());
const permission = vi.hoisted(() => vi.fn((key: string) => true));
const copied = vi.hoisted(() => vi.fn());

vi.mock("@/lib/api/client", () => ({
  apiClient: { patch, get, post: vi.fn(), delete: vi.fn() },
}));
vi.mock("sonner", () => ({ toast: { success: toastSuccess, error: toastError } }));
vi.mock("@/hooks/auth/AuthProvider", () => ({
  usePermission: (keyLocal: string) => permission(keyLocal),
}));
vi.mock("@/lib/clipboard", () => ({
  copyToClipboard: (text: string) => {
    copied(text);
    return Promise.resolve(true);
  },
}));

const SOURCE: WebhookSourceRow = {
  id: "src-1",
  organization_id: "org-1",
  name: "Landing page",
  path_token: "tok-abc",
  is_active: true,
  authorize_ai_on_capture: false,
  update_existing_lead_on_capture: false,
  reuse_open_lead_on_capture: false,
  kind: "lead_capture",
  last_received_at: null,
  default_pipeline_id: "p-1",
  default_stage_id: "s-1",
  redirect_to: null,
  field_map: {},
  form_fields: [],
  has_secret: false,
  meta_page_id: null,
  meta_lead_retrieval: false,
  has_meta_page_token: false,
  created_at: "2026-09-30T10:00:00Z",
  updated_at: "2026-09-30T10:00:00Z",
  last_change_actor_kind: null,
  last_change_at: null,
};

function renderPanel(source: Partial<WebhookSourceRow> = {}) {
  const client = new QueryClient({ defaultOptions: { queries: { retry: false } } });
  return render(
    <QueryClientProvider client={client}>
      <SourceDetail source={{ ...SOURCE, ...source }} open onOpenChange={() => {}} />
    </QueryClientProvider>,
  );
}

function secretSent(): string {
  const body = patch.mock.calls[0]?.[1] as { secret?: string } | undefined;
  return body?.secret ?? "";
}

beforeEach(() => {
  patch.mockReset();
  get.mockReset();
  get.mockResolvedValue({ data: [] });
  toastSuccess.mockReset();
  toastError.mockReset();
  copied.mockReset();
  permission.mockReset();
  permission.mockImplementation((keyLocal) => keyLocal === "webhooks.manage");
});

describe("webhook source — subscription (HMAC)", () => {
  it("no signature: badge Off and just the generate button", () => {
    renderPanel({ has_secret: false });

    expect(screen.getByText("Off")).toBeTruthy();
    expect(screen.getByRole("button", { name: "Generate secret" })).toBeTruthy();
    expect(screen.queryByRole("button", { name: "Change secret" })).toBeNull();
    expect(screen.queryByRole("button", { name: "Remove secret" })).toBeNull();

    expect(permission).toHaveBeenCalledWith("webhooks.manage");
  });

  it("⭐ generate sends 64 hex in PATCH, shows the value once and turns on the badge", async () => {
    patch.mockResolvedValue({ data: { ...SOURCE, has_secret: true } });
    const user = userEvent.setup();
    renderPanel({ has_secret: false });

    await user.click(screen.getByRole("button", { name: "Generate secret" }));
    await waitFor(() => expect(patch).toHaveBeenCalledTimes(1));

    expect(patch.mock.calls[0]?.[0]).toBe("/api/v1/webhook-sources/src-1");

    expect(secretSent()).toMatch(/^[0-9a-f]{64}$/);


    expect(await screen.findByText(secretSent())).toBeTruthy();
    expect(screen.getByText("Save it now. It won't be shown again.")).toBeTruthy();

    await waitFor(() => expect(screen.getByText("On")).toBeTruthy());
  });

  it("⭐ the value does not go to toast — toast survives the screen change", async () => {
    patch.mockResolvedValue({ data: { ...SOURCE, has_secret: true } });
    const user = userEvent.setup();
    renderPanel({ has_secret: false });

    await user.click(screen.getByRole("button", { name: "Generate secret" }));
    await waitFor(() => expect(toastSuccess).toHaveBeenCalled());

    const value = secretSent();
    for (const [text] of toastSuccess.mock.calls) {
      expect(String(text)).not.toContain(value);
    }
    expect(toastSuccess).toHaveBeenCalledWith("Signature turned on.");
  });

  it("copy takes the value to the clipboard, and only it", async () => {
    patch.mockResolvedValue({ data: { ...SOURCE, has_secret: true } });
    const user = userEvent.setup();
    renderPanel({ has_secret: false });

    await user.click(screen.getByRole("button", { name: "Generate secret" }));


    const code = await screen.findByText(secretSent());


    await user.click(code.parentElement!.querySelector("button")!);

    await waitFor(() => expect(copied).toHaveBeenCalledWith(secretSent()));
  });

  it("copy buttons have accessible names", async () => {
    patch.mockResolvedValue({ data: { ...SOURCE, has_secret: true } });
    const user = userEvent.setup();
    renderPanel({ has_secret: false });

    expect(screen.getByRole("button", { name: "Copy address" })).toBeTruthy();

    await user.click(screen.getByRole("button", { name: "Generate secret" }));
    await screen.findByText(secretSent());

    expect(screen.getByRole("button", { name: "Copy secret" })).toBeTruthy();
  });

  it("⭐ with subscription turned on, the screen opens without any value", () => {
    renderPanel({ has_secret: true });

    expect(screen.getByText("On")).toBeTruthy();
    expect(screen.getByRole("button", { name: "Change secret" })).toBeTruthy();
    expect(screen.getByRole("button", { name: "Remove secret" })).toBeTruthy();
    expect(screen.queryByText("Save it now. It won't be shown again.")).toBeNull();
    expect(document.body.textContent ?? "").not.toMatch(/[0-9a-f]{64}/);
    expect(document.body.textContent).toContain("Signature (HMAC)");
  });

  it("⭐ with subscription turned on, trial without subscription is not offered", () => {
    renderPanel({ has_secret: true });

    const button = screen.getByRole("button", { name: "Send test lead" });
    expect((button as HTMLButtonElement).disabled).toBe(true);
    expect(
      screen.getByText("With the signature on, test from the system that sends the data."),
    ).toBeTruthy();
  });

  it("CONTROL: without subscription, the test remains clickable", () => {
    renderPanel({ has_secret: false });

    const button = screen.getByRole("button", { name: "Send test lead" });
    expect((button as HTMLButtonElement).disabled).toBe(false);
  });

  it("switching warns that the integrations stop, and only then generates another", async () => {
    patch.mockResolvedValue({ data: { ...SOURCE, has_secret: true } });
    const user = userEvent.setup();
    renderPanel({ has_secret: true });

    await user.click(screen.getByRole("button", { name: "Change secret" }));
    expect(
      await screen.findByText(
        "Integrations that use the current secret will stop working until they are updated.",
      ),
    ).toBeTruthy();
    expect(patch).not.toHaveBeenCalled();

    await user.click(screen.getByRole("button", { name: "Switch" }));
    await waitFor(() => expect(patch).toHaveBeenCalledTimes(1));
    expect(secretSent()).toMatch(/^[0-9a-f]{64}$/);
  });

  it("remove sends null secret and erases the value from the screen", async () => {
    patch.mockResolvedValue({ data: { ...SOURCE, has_secret: false } });
    const user = userEvent.setup();
    renderPanel({ has_secret: true });

    await user.click(screen.getByRole("button", { name: "Remove secret" }));
    await user.click(await screen.findByRole("button", { name: "Remove" }));

    await waitFor(() => expect(patch).toHaveBeenCalledTimes(1));
    expect(patch).toHaveBeenCalledWith("/api/v1/webhook-sources/src-1", { secret: null });
    await waitFor(() => expect(screen.getByText("Off")).toBeTruthy());
  });

  it("⭐ PATCH that fails doesn't lie: the screen remains in the same state as before", async () => {
    patch.mockRejectedValue(new Error("encryption_unavailable"));
    const user = userEvent.setup();
    renderPanel({ has_secret: false });

    await user.click(screen.getByRole("button", { name: "Generate secret" }));
    await waitFor(() => expect(patch).toHaveBeenCalledTimes(1));

    expect(screen.getByText("Off")).toBeTruthy();
    expect(screen.queryByText("Save it now. It won't be shown again.")).toBeNull();
    expect(document.body.textContent ?? "").not.toMatch(/[0-9a-f]{64}/);
    expect(toastSuccess).not.toHaveBeenCalled();


    expect(screen.getByRole("button", { name: "Generate secret" })).toBeTruthy();
  });

  it("curl snippet teaches signature when it is on", () => {


    const { unmount } = renderPanel({ has_secret: true });
    expect(document.body.textContent).toContain("x-deskcomm-signature");
    unmount();

    renderPanel({ has_secret: false });
    expect(document.body.textContent).not.toContain("x-deskcomm-signature:");
  });

  it("⭐ those who don't generate webhooks won't see any subscription buttons", () => {
    permission.mockImplementation(() => false);
    renderPanel({ has_secret: true });


    expect(screen.getByText("On")).toBeTruthy();
    expect(screen.queryByRole("button", { name: "Change secret" })).toBeNull();
    expect(screen.queryByRole("button", { name: "Remove secret" })).toBeNull();
    expect(screen.queryByRole("button", { name: "Generate secret" })).toBeNull();
  });
});


describe("AI authorization by form source", () => {
  it("opens when turned off and only confirms the change after the persisted response", async () => {
    patch.mockResolvedValue({ data: { ...SOURCE, authorize_ai_on_capture: true } });
    renderPanel({ has_secret: true });
    const control = screen.getByRole("switch", { name: "Authorize AI for leads from this form" });
    expect(control.getAttribute("aria-checked")).toBe("false");
    await userEvent.setup().click(control);
    await waitFor(() => expect(patch).toHaveBeenCalledWith("/api/v1/webhook-sources/src-1", { authorize_ai_on_capture: true }));
    await waitFor(() => expect(control.getAttribute("aria-checked")).toBe("true"));
  });
  it("respects source management permission", () => {
    permission.mockReturnValue(false);
    renderPanel({ has_secret: true });
    expect((screen.getByRole("switch", { name: "Authorize AI for leads from this form" }) as HTMLButtonElement).disabled).toBe(true);
  });
  it("write failure keeps the option off", async () => {
    patch.mockRejectedValue(new Error("synthetic failure"));
    renderPanel({ has_secret: true });
    const control = screen.getByRole("switch", { name: "Authorize AI for leads from this form" });
    await userEvent.setup().click(control);
    await waitFor(() => expect(patch).toHaveBeenCalledTimes(1));
    await waitFor(() => expect((control as HTMLButtonElement).disabled).toBe(false));
    expect(control.getAttribute("aria-checked")).toBe("false");
  });
});

it("source without signature does not allow enabling AI authorization", () => {
  renderPanel({ has_secret: false });
  expect((screen.getByRole("switch", { name: "Authorize AI for leads from this form" }) as HTMLButtonElement).disabled).toBe(true);
});
