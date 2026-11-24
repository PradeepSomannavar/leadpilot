import { QueryClient, QueryClientProvider } from "@tanstack/react-query";
import { act, fireEvent, render, screen } from "@testing-library/react";
import { afterEach, beforeEach, describe, expect, it, vi } from "vitest";
import { RotateCredentialDialog } from "./RotateCredentialDialog";
import { credentialStatus, useCredentialsList, type CredentialRow } from "@/hooks/ai/useCredentials";

const api = vi.hoisted(() => ({ get: vi.fn(), patch: vi.fn() }));
const warnings = vi.hoisted(() => ({ success: vi.fn(), error: vi.fn(), loading: vi.fn(), dismiss: vi.fn() }));
vi.mock("next/navigation", () => ({ useRouter: () => ({ refresh: vi.fn() }) }));
vi.mock("../_actions", () => ({ refreshCredentialsView: vi.fn() }));
vi.mock("@/lib/api/client", () => ({ apiClient: api }));
vi.mock("sonner", () => ({ toast: warnings }));

const previous: CredentialRow = {
  id: "c1",
  organization_id: "o1",
  provider: "typesafe",
  label: "Jev (TypeSafe AI)",
  api_key_last4: "cdef",
  validated_at: null,
  validation_error: null,
  models_available: null,
  is_active: true,
  created_by: null,
  created_at: new Date(Date.now() - 60 * 60_000).toISOString(),
  updated_at: new Date(Date.now() - 60 * 60_000).toISOString(),
};

function Status() {
  const { data } = useCredentialsList({ initialData: [previous] });
  const row = data?.[0];
  return <p data-testid="status">{row ? credentialStatus(row) : ""}</p>;
}

describe("RotateCredentialDialog — after key rotation", () => {
  beforeEach(() => vi.useFakeTimers({ shouldAdvanceTime: true }));
  afterEach(() => vi.useRealTimers());

  it("refetches until key validation completes even when it takes more than 3 seconds", async () => {
    let row = previous;
    api.get.mockImplementation(async () => ({ data: [row] }));
    api.patch.mockResolvedValue({ data: { id: "c1" } });

    render(
      <QueryClientProvider client={new QueryClient()}>
        <Status />
        <RotateCredentialDialog open onOpenChange={() => {}} credential={previous} />
      </QueryClientProvider>,
    );

    fireEvent.change(screen.getByLabelText("New key (optional)"), {
      target: { value: "apikey_0123456789abcdef" },
    });
    await act(async () => {
      fireEvent.click(screen.getByRole("button", { name: "Save" }));
    });
    expect(api.patch).toHaveBeenCalledTimes(1);

    // The new key's test finishes at 4 seconds, after the 3-second refetch.
    await act(() => vi.advanceTimersByTimeAsync(4000));
    expect(screen.getByTestId("status")).toHaveTextContent(/^unvalidated$/);
    row = { ...previous, validated_at: new Date().toISOString(), models_available: ["jev-latest"] };

    await act(() => vi.advanceTimersByTimeAsync(3000));
    expect(screen.getByTestId("status")).toHaveTextContent(/^validated$/);
    expect(warnings.success).toHaveBeenCalledWith("Validada — 1 modelos disponíveis.");

    // Stop refetching when the result arrives.
    const reads = api.get.mock.calls.length;
    await act(() => vi.advanceTimersByTimeAsync(10_000));
    expect(api.get.mock.calls.length).toBe(reads);
  });
});
