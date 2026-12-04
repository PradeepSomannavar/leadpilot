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

function createContact() {
  return screen.getByRole("button", { name: "Create contact" });
}

afterEach(() => {
  cleanup();
  orgActive.atual = { currency: "BRL", country: null };
  vi.clearAllMocks();
});

describe("CPF field: acceptance matrix for #3496", () => {
  it("1. Empty is valid: leaving without typing neither warns nor prevents creation", async () => {
    const user = userEvent.setup();
    render(<NewContactDialog open onOpenChange={() => {}} />);

    const field = screen.getByLabelText(/CPF/i);
    await user.click(field);
    await user.tab();

    expect(screen.queryByRole("alert")).toBeNull();
    expect(field.getAttribute("aria-invalid")).toBeNull();
    expect(createContact()).toBeEnabled();
  });

  it("2. An incorrect digit warns IN THE FIELD on blur", async () => {
    const userLocal = userEvent.setup();
    render(<NewContactDialog open onOpenChange={() => {}} />);

    const fieldLocal = screen.getByLabelText(/CPF/i);
    await userLocal.type(fieldLocal, "123.456.789-00");
    expect(screen.queryByRole("alert")).toBeNull();
    await userLocal.tab();

    const errorLocal = await screen.findByRole("alert");
    expect(errorLocal.textContent).toBe("invalid CPF");
    expect(fieldLocal.getAttribute("aria-invalid")).toBe("true");
    expect(fieldLocal.getAttribute("aria-describedby")).toBe("cpf-erro");
  });

  it("2b. An invalid CPF prevents submission", async () => {
    const userLocal2 = userEvent.setup();
    api.post.mockResolvedValue({ data: { contact: { id: "contato-teste" } } });
    render(<NewContactDialog open onOpenChange={() => {}} />);
    await userLocal2.type(screen.getByLabelText(/^Email$/), "contato@example.test");

    const fieldLocal2 = screen.getByLabelText(/CPF/i);
    await userLocal2.type(fieldLocal2, "123.456.789-00");
    await userLocal2.tab();
    await screen.findByRole("alert");

    expect(createContact()).toBeDisabled();
    await userLocal2.click(createContact());
    expect(api.post).not.toHaveBeenCalled();
  });

  it("3. Correcting the number clears the notice without leaving the field", async () => {
    const userLocal3 = userEvent.setup();
    render(<NewContactDialog open onOpenChange={() => {}} />);

    const fieldLocal3 = screen.getByLabelText(/CPF/i);
    await userLocal3.type(fieldLocal3, "123.456.789-00");
    await userLocal3.tab();
    await screen.findByRole("alert");

    await userLocal3.clear(fieldLocal3);
    await userLocal3.type(fieldLocal3, "529.982.247-25");
    await waitFor(() => expect(screen.queryByRole("alert")).toBeNull());
    expect(fieldLocal3.getAttribute("aria-invalid")).toBeNull();
    expect(createContact()).toBeEnabled();
  });

  it("4. A valid masked value passes", async () => {
    const userLocal4 = userEvent.setup();
    render(<NewContactDialog open onOpenChange={() => {}} />);

    const fieldLocal4 = screen.getByLabelText(/CPF/i);
    await userLocal4.type(fieldLocal4, "529.982.247-25");
    await userLocal4.tab();

    expect(screen.queryByRole("alert")).toBeNull();
    expect(fieldLocal4.getAttribute("aria-invalid")).toBeNull();
  });

  it("5. A valid unmasked value gets the SAME verdict as the masked value", async () => {
    const userLocal5 = userEvent.setup();
    render(<NewContactDialog open onOpenChange={() => {}} />);

    const fieldLocal5 = screen.getByLabelText(/CPF/i);
    await userLocal5.type(fieldLocal5, "52998224725");
    await userLocal5.tab();

    expect(screen.queryByRole("alert")).toBeNull();
    expect(fieldLocal5.getAttribute("aria-invalid")).toBeNull();
  });

  it("6. The payload remains as typed: only `.trim()`", async () => {
    const userLocal6 = userEvent.setup();
    api.post.mockResolvedValue({ data: { contact: { id: "contato-teste" } } });
    render(<NewContactDialog open onOpenChange={() => {}} />);

    await userLocal6.type(screen.getByLabelText(/^Email$/), "contato@example.test");
    await userLocal6.type(screen.getByLabelText(/CPF/i), " 529.982.247-25 ");
    await userLocal6.tab();
    await userLocal6.click(createContact());

    await waitFor(() => expect(api.post).toHaveBeenCalledOnce());
    expect(api.post).toHaveBeenCalledWith(
      "/api/v1/contacts",
      expect.objectContaining({ cpf: "529.982.247-25" }),
    );
  });
});
