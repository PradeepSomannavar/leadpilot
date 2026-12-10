import { cleanup, fireEvent, render, screen, waitFor } from "@testing-library/react";
import { QueryClient, QueryClientProvider } from "@tanstack/react-query";
import { afterEach, beforeEach, describe, expect, it, vi } from "vitest";

import { IdiomaProvider } from "@/lib/i18n/LanguageProvider";
import { CredentialCard } from "@/app/app/ai/credentials/_components/CredentialCard";
import type { CredentialRow } from "@/hooks/ai/useCredentials";

const api = vi.hoisted(() => ({ get: vi.fn(), patch: vi.fn(), post: vi.fn(), delete: vi.fn() }));
vi.mock("@/lib/api/client", () => ({ apiClient: api }));
vi.mock("@/components/feedback/ApiErrorToast", () => ({ showApiError: vi.fn() }));
vi.mock("next/navigation", () => ({ useRouter: () => ({ refresh: vi.fn() }) }));
vi.mock("sonner", () => ({
  toast: { success: vi.fn(), error: vi.fn(), loading: vi.fn(() => "t"), dismiss: vi.fn() },
}));
vi.mock("@/app/app/ai/credentials/_actions", () => ({
  refreshCredentialsView: vi.fn(async () => {}),
}));

let client: QueryClient;

const credential: CredentialRow = {
  id: "22222222-2222-4222-8222-222222222222",
  organization_id: "11111111-1111-4111-8111-111111111111",
  provider: "anthropic",
  label: "Production",
  api_key_last4: "ABCD",
  validated_at: new Date().toISOString(),
  validation_error: null,
  models_available: ["claude-x"],
  is_active: true,
  created_by: "actor",
  created_at: new Date().toISOString(),
  updated_at: new Date().toISOString(),
};

function build(usageCount: number) {
  return render(
    <IdiomaProvider locale="pt-BR">
      <QueryClientProvider client={client}>
        <CredentialCard credential={credential} canWrite usageCount={usageCount} />
      </QueryClientProvider>
    </IdiomaProvider>,
  );
}

beforeEach(() => {
  vi.clearAllMocks();
  client = new QueryClient({ defaultOptions: { queries: { retry: false } } });
  api.patch.mockResolvedValue({ data: credential });
});
afterEach(() => {
  cleanup();
  client.clear();
});

describe("CredentialCard — edit/rotate", () => {
  it("even in use, the edit button is available and saves the new key", async () => {
    build(3);

    const edit = screen.getByRole("button", { name: /Edit credential/i });
    expect(edit).toBeEnabled();
    fireEvent.click(edit);


    const fieldName = await screen.findByLabelText("Name");
    expect((fieldName as HTMLInputElement).value).toBe("Production");

    fireEvent.change(screen.getByLabelText("New key (optional)"), {
      target: { value: "sk-ant-api03-NOVA-1234567890" },
    });
    fireEvent.click(screen.getByRole("button", { name: /^Save$/i }));

    await waitFor(() =>
      expect(api.patch).toHaveBeenCalledWith(
        `/api/v1/ai/credentials/${credential.id}`,
        { api_key: "sk-ant-api03-NOVA-1234567890" },
      ),
    );
  });

  it("renaming only sends the label — does not rotate the key", async () => {
    build(0);

    fireEvent.click(screen.getByRole("button", { name: /Edit credential/i }));
    const fieldName = await screen.findByLabelText("Name");
    fireEvent.change(fieldName, { target: { value: "Production 2" } });
    fireEvent.click(screen.getByRole("button", { name: /^Save$/i }));

    await waitFor(() =>
      expect(api.patch).toHaveBeenCalledWith(
        `/api/v1/ai/credentials/${credential.id}`,
        { label: "Production 2" },
      ),
    );
  });

  it("without change, saving is disabled (there is no empty request)", async () => {
    build(0);
    fireEvent.click(screen.getByRole("button", { name: /Edit credential/i }));
    await screen.findByLabelText("Name");
    expect(screen.getByRole("button", { name: /^Save$/i })).toBeDisabled();
    expect(api.patch).not.toHaveBeenCalled();
  });
});
