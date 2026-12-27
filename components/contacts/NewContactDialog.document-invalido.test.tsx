import { QueryClient, QueryClientProvider } from "@tanstack/react-query";
import { cleanup, render as renderRTL, screen, waitFor } from "@testing-library/react";
import userEvent from "@testing-library/user-event";
import type { ReactElement } from "react";
import { afterEach, describe, expect, it, vi } from "vitest";

const orgActive = vi.hoisted(() => ({ atual: { currency: "BRL", country: null as string | null } }));
vi.mock("@/hooks/auth/AuthProvider", () => ({
  useActiveOrg: () => orgActive.atual,
  useAuth: () => ({ activeOrg: null }),
}));
vi.mock("@/hooks/i18n/useT", () => ({ useT: () => (s: string) => s }));
const api = vi.hoisted(() => ({ get: vi.fn(), post: vi.fn(), patch: vi.fn() }));
vi.mock("@/lib/api/client", () => ({ apiClient: api }));
vi.mock("sonner", () => ({ toast: { success: vi.fn(), error: vi.fn() } }));
vi.mock("@/components/feedback/ApiErrorToast", () => ({ showApiError: vi.fn() }));

import { NewContactDialog } from "@/components/contacts/NewContactDialog";

function render(ui: ReactElement) {
  const client = new QueryClient({ defaultOptions: { queries: { retry: false } } });
  return renderRTL(<QueryClientProvider client={client}>{ui}</QueryClientProvider>);
}

afterEach(() => {
  cleanup();
  orgActive.atual = { currency: "BRL", country: null };
  vi.clearAllMocks();
});

describe("Contact document: the screen validates in the field", () => {
  it("CPF with an incorrect digit warns below the field on blur without clicking create", async () => {
    const user = userEvent.setup();
    render(<NewContactDialog open onOpenChange={() => {}} />);

    const field = screen.getByLabelText(/CPF/i);
    await user.type(field, "123.456.789-00");
    await user.tab();

    const errorLocal = await screen.findByRole("alert");
    expect(errorLocal.textContent).toBe("invalid CPF");
    expect(field.getAttribute("aria-invalid")).toBe("true");
    expect(field.getAttribute("aria-describedby")).toBe("cpf-erro");
    expect(api.post).not.toHaveBeenCalled();
  });

  it("A valid CPF produces no warning", async () => {
    const userLocal = userEvent.setup();
    render(<NewContactDialog open onOpenChange={() => {}} />);

    await userLocal.type(screen.getByLabelText(/CPF/i), "529.982.247-25");
    await userLocal.tab();

    expect(screen.queryByRole("alert")).toBeNull();
    expect(screen.getByLabelText(/CPF/i).getAttribute("aria-invalid")).toBeNull();
  });

  it("Invalid submit sends nothing; correcting clears the error and allows creation", async () => {
    const userLocal2 = userEvent.setup();
    api.post.mockResolvedValue({ data: { contact: { id: "contato-teste" } } });
    render(<NewContactDialog open onOpenChange={() => {}} />);
    await userLocal2.type(screen.getByLabelText(/^Email$/), "contato@example.test");
    const fieldLocal = screen.getByLabelText(/CPF/i);
    await userLocal2.type(fieldLocal, "123.456.789-00");
    await userLocal2.click(screen.getByRole("button", { name: "Create contact" }));
    await screen.findByRole("alert");
    expect(api.post).not.toHaveBeenCalled();

    await userLocal2.clear(fieldLocal);
    await userLocal2.type(fieldLocal, "529.982.247-25");
    await userLocal2.tab();
    await waitFor(() => expect(screen.queryByRole("alert")).toBeNull());
    await userLocal2.click(screen.getByRole("button", { name: "Create contact" }));
    await waitFor(() => expect(api.post).toHaveBeenCalledOnce());
    expect(api.post).toHaveBeenCalledWith(
      "/api/v1/contacts",
      expect.objectContaining({ cpf: "529.982.247-25" }),
    );
  });

  it("Empty remains optional: leaving without typing produces no warning", async () => {
    const userLocal3 = userEvent.setup();
    render(<NewContactDialog open onOpenChange={() => {}} />);

    await userLocal3.click(screen.getByLabelText(/CPF/i));
    await userLocal3.tab();

    expect(screen.queryByRole("alert")).toBeNull();
  });
});
