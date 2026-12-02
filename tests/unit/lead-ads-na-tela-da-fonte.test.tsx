import { QueryClient, QueryClientProvider } from "@tanstack/react-query";
import { render, screen, waitFor } from "@testing-library/react";
import userEvent from "@testing-library/user-event";
import { beforeEach, describe, expect, it, vi } from "vitest";

import { LeadAdsDaMeta } from "@/app/app/webhooks/_components/LeadAdsDaMeta";
import type { WebhookSourceRow } from "@/hooks/webhooks/useWebhookSources";

const patch = vi.hoisted(() => vi.fn());
const permission = vi.hoisted(() => vi.fn((key: string) => true));

vi.mock("@/lib/api/client", () => ({
  apiClient: { patch, get: vi.fn(), post: vi.fn(), delete: vi.fn() },
}));
vi.mock("sonner", () => ({ toast: { success: vi.fn(), error: vi.fn() } }));
vi.mock("@/hooks/auth/AuthProvider", () => ({
  usePermission: (keyLocal: string) => permission(keyLocal),
}));

const SOURCE: WebhookSourceRow = {
  id: "src-1",
  organization_id: "org-1",
  name: "Anúncios",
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
  created_at: "2026-11-10T10:00:00Z",
  updated_at: "2026-11-10T10:00:00Z",
  last_change_actor_kind: null,
  last_change_at: null,
};

function renderPort(source: Partial<WebhookSourceRow> = {}) {
  const client = new QueryClient({ defaultOptions: { queries: { retry: false } } });
  return render(
    <QueryClientProvider client={client}>
      <LeadAdsDaMeta source={{ ...SOURCE, ...source }} />
    </QueryClientProvider>,
  );
}

beforeEach(() => {
  patch.mockReset();
  permission.mockReset();
  permission.mockImplementation((keyLocal) => keyLocal === "settings.write");
});

describe("Lead Ads on the source screen", () => {
  it("Those who don't manage it don't see the token or turn on the search", () => {
    permission.mockImplementation(() => false);
    renderPort();
    expect(screen.queryByLabelText("Page token")).toBeNull();
    expect(screen.getByText("Only whoever manages the organization turns this option on.")).toBeTruthy();
    expect((screen.getByRole("switch") as HTMLButtonElement).disabled).toBe(true);
    expect(permission).toHaveBeenCalledWith("settings.write");
  });

  it("⭐ save sends the token with the blank page, and shows the page that the server saved", async () => {
    patch.mockResolvedValue({ data: { ...SOURCE, meta_page_id: "1029384756", has_meta_page_token: true } });
    const user = userEvent.setup();
    renderPort();

    await user.type(screen.getByLabelText("Page token"), "EAAB-token-da-pagina");
    await user.click(screen.getByRole("button", { name: "Save page and token" }));

    await waitFor(() => expect(patch).toHaveBeenCalledTimes(1));
    expect(patch.mock.calls[0]?.[0]).toBe("/api/v1/webhook-sources/src-1");
    expect(patch.mock.calls[0]?.[1]).toEqual({ meta_page_id: null, meta_page_token: "EAAB-token-da-pagina" });
    await waitFor(() =>
      expect((screen.getByLabelText("Facebook Page (id)") as HTMLInputElement).value).toBe("1029384756"),
    );
    expect((screen.getByLabelText("Page token") as HTMLInputElement).value).toBe("");
    expect(screen.getByRole("button", { name: "Remove token" })).toBeTruthy();
  });

  it("the search does not turn on without a saved token", () => {
    renderPort();
    expect((screen.getByRole("switch") as HTMLButtonElement).disabled).toBe(true);
  });

  it("with the token stored, turning on the search only sends the key", async () => {
    patch.mockResolvedValue({ data: { ...SOURCE, has_meta_page_token: true, meta_lead_retrieval: true } });
    const user = userEvent.setup();
    renderPort({ has_meta_page_token: true, meta_page_id: "1029384756" });
    await user.click(screen.getByRole("switch"));
    await waitFor(() => expect(patch).toHaveBeenCalledTimes(1));
    expect(patch.mock.calls[0]?.[1]).toEqual({ meta_lead_retrieval: true });
  });
});
