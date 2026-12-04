import { render, screen, waitFor } from "@testing-library/react";
import userEvent from "@testing-library/user-event";
import { QueryClient, QueryClientProvider } from "@tanstack/react-query";
import type { ReactNode } from "react";
import { afterEach, beforeEach, describe, expect, it, vi } from "vitest";

import { apiClient } from "@/lib/api/client";
import { ProvedorDeCoresDasEtiquetas } from "@/components/tags/CoresDasEtiquetas";
import { EditContactDialog } from "@/components/contacts/EditContactDialog";
import { EtiquetasDoContato } from "@/components/contacts/EtiquetasDoContato";
import { NewContactDialog } from "@/components/contacts/NewContactDialog";
import type { Contact } from "@/lib/types/contacts";

const mutateCreate = vi.hoisted(() => vi.fn(async () => ({ data: { contact: null } })));

const state = vi.hoisted(() => ({ papel: "manager" as string }));

vi.mock("@/hooks/auth/AuthProvider", () => ({
  useAuth: () => ({ activeOrg: { orgId: "org-1", role: state.papel } }),
  useActiveOrg: () => ({
    orgId: "org-1",
    role: state.papel,
    name: "Organização de teste",
    currency: "BRL",
    country: null,
  }),
}));
vi.mock("@/hooks/i18n/useT", () => ({ useT: () => (s: string) => s }));
vi.mock("sonner", () => ({ toast: Object.assign(vi.fn(), { success: vi.fn(), error: vi.fn() }) }));
vi.mock("@/hooks/contacts/useUpdateContact", () => ({
  useUpdateContact: () => ({ mutateAsync: vi.fn(), isPending: false }),
}));
vi.mock("@/hooks/contacts/useCreateContact", () => ({
  useCreateContact: () => ({ mutateAsync: mutateCreate, isPending: false }),
}));
vi.mock("@/lib/api/client", () => ({
  apiClient: {
    get: vi.fn(async (url: unknown) => {
      if (String(url).includes("/api/v1/tags/cores")) {
        return {
          data: [
            { tag: "vip", cor: "#0091ff" },
            { tag: "fornecedor", cor: "#cf3716" },
          ],
        };
      }
      return { data: ["vip", "fornecedor"] };
    }),
    post: vi.fn().mockResolvedValue({}),
    patch: vi.fn().mockResolvedValue({}),
    delete: vi.fn().mockResolvedValue({}),
  },
}));

const BLUE = "#0091ff";
const PURPLE = "#ab4aba";

function sameColor(el: HTMLElement | null, hex: string): boolean {
  if (!el) return false;
  const n = Number.parseInt(hex.replace("#", ""), 16);
  const expected = `rgb(${(n >> 16) & 255}, ${(n >> 8) & 255}, ${n & 255})`;
  return window.getComputedStyle(el).backgroundColor === expected;
}

function wrap(ui: ReactNode) {
  const qc = new QueryClient({
    defaultOptions: { queries: { retry: false }, mutations: { retry: false } },
  });
  return render(
    <QueryClientProvider client={qc}>
      <ProvedorDeCoresDasEtiquetas>{ui}</ProvedorDeCoresDasEtiquetas>
    </QueryClientProvider>,
  );
}

function renderField(props: Partial<Parameters<typeof EtiquetasDoContato>[0]> = {}) {
  const onChange = vi.fn();
  const onSetColor = vi.fn();
  wrap(
    <EtiquetasDoContato
      value={[]}
      onChange={onChange}
      onDefinirCor={onSetColor}
      {...props}
    />,
  );
  return { onChange, onDefinirCor: onSetColor };
}

const field = () => screen.getByLabelText("Add tag");
const confirmPalette = () => screen.getByRole("button", { name: "Add tag" });

const CONTACT = {
  id: "ct-3235",
  organization_id: "org-1",
  name: "Joana Prado",
  display_name: null,
  email: null,
  email_normalized: null,
  phone_number: null,
  cpf_available: false,
  birthdate: null,
  is_blocked: false,
  is_personal: false,
  blocked_reason: null,
  is_anonymized: false,
  anonymized_at: null,
  is_merged_into: null,
  merged_at: null,
  consent: {},
  tags: ["VIP"],
  source: "manual",
  source_metadata: {},
  custom_fields: {},
  created_at: "2026-09-14T10:00:00.000Z",
  updated_at: "2026-09-14T10:00:00.000Z",
  last_activity_at: null,
  first_service_at: null,
  ai_opt_out: false,
} satisfies Contact;

beforeEach(() => {
  state.papel = "manager";
  vi.clearAllMocks();
});

afterEach(() => {
  vi.unstubAllGlobals();
});

describe("EtiquetasDoContato — color in the record (issue #3235)", () => {
  it("The suggestion uses its vocabulary tone and remains dashed", async () => {
    renderField({ vocabulario: ["vip", "fornecedor"] });

    const vip = await screen.findByTestId("sugestao-vip");
    await waitFor(() => expect(sameColor(vip, BLUE)).toBe(true));
    expect(sameColor(screen.getByTestId("sugestao-fornecedor"), "#cf3716")).toBe(true);
    expect(vip.className).toContain("border-dashed");
    expect(vip).toHaveTextContent("vip");
  });

  it("An uncolored tag stays unchanged: no invented color", async () => {
    renderField({ vocabulario: ["vip", "sem-cor"] });

    const vip = await screen.findByTestId("sugestao-vip");
    await waitFor(() => expect(sameColor(vip, BLUE)).toBe(true));
    expect(screen.getByTestId("sugestao-sem-cor").getAttribute("style")).toBeNull();
  });

  it("Clicking a suggestion opens the palette with its CURRENT tone selected; changing saves definir_cor with identical spelling", async () => {
    const user = userEvent.setup();
    const { onChange, onDefinirCor: onSetColorLocal } = renderField({ vocabulario: ["VIP"] });

    const suggestion = await screen.findByTestId("sugestao-vip");
    await waitFor(() => expect(sameColor(suggestion, BLUE)).toBe(true));
    await user.click(suggestion);

    await waitFor(() =>
      expect(screen.getByRole("button", { name: "Blue" })).toHaveAttribute(
        "aria-pressed",
        "true",
      ),
    );
    await user.click(screen.getByRole("button", { name: "Purple" }));
    await user.click(confirmPalette());

    expect(onChange).toHaveBeenCalledWith(["VIP"]);
    expect(onSetColorLocal).toHaveBeenCalledWith("VIP", PURPLE);
  });

  it("Confirming the palette without changing tone does not save color again", async () => {
    const user = userEvent.setup();
    const { onChange, onDefinirCor: onSetColorLocal2 } = renderField({ vocabulario: ["VIP"] });

    const suggestionLocal = await screen.findByTestId("sugestao-vip");
    await waitFor(() => expect(sameColor(suggestionLocal, BLUE)).toBe(true));
    await user.click(suggestionLocal);
    await user.click(await screen.findByRole("button", { name: "Blue" }));
    await user.click(confirmPalette());

    expect(onChange).toHaveBeenCalledWith(["VIP"]);
    expect(onSetColorLocal2).not.toHaveBeenCalled();
  });

  it("A NEW tag created through the record passes through the palette before joining the list", async () => {
    const user = userEvent.setup();
    const { onChange, onDefinirCor: onSetColorLocal3 } = renderField({ vocabulario: ["vip"] });

    await user.type(field(), "cliente diamante");
    await user.click(screen.getByTestId("criar-etiqueta"));
    await user.click(await screen.findByRole("button", { name: "Purple" }));
    await user.click(confirmPalette());

    expect(onChange).toHaveBeenCalledWith(["cliente diamante"]);
    expect(onSetColorLocal3).toHaveBeenCalledWith("cliente diamante", PURPLE);
  });

  it("Explicitly choosing no color saves no color", async () => {
    const user = userEvent.setup();
    const { onChange, onDefinirCor: onSetColorLocal4 } = renderField({ vocabulario: ["vip"] });

    await user.type(field(), "cliente diamante");
    await user.click(screen.getByTestId("criar-etiqueta"));
    await user.click(await screen.findByRole("button", { name: "No color" }));
    await user.click(confirmPalette());

    expect(onChange).toHaveBeenCalledWith(["cliente diamante"]);
    expect(onSetColorLocal4).not.toHaveBeenCalled();
  });

  it("Without vocabulary permission the field is unchanged: no trigger and direct creation", async () => {
    const user = userEvent.setup();
    const { onChange, onDefinirCor: onSetColorLocal5 } = renderField({
      value: ["vip"],
      vocabulario: ["vip"],
      onDefinirCor: undefined,
    });

    expect(screen.queryByRole("button", { name: "Cor da etiqueta vip" })).toBeNull();

    await user.type(field(), "cliente diamante{Enter}");
    expect(onChange).toHaveBeenCalledWith(["vip", "cliente diamante"]);
    expect(onSetColorLocal5).not.toHaveBeenCalled();
  });
});

describe("EditContactDialog — the record provides the palette to vocabulary editors", () => {
  it("manager: the color trigger exists and POST sends the body expected by the route", async () => {
    const user = userEvent.setup();
    wrap(
      <EditContactDialog
        contact={CONTACT}
        open
        onOpenChange={vi.fn()}
        vocabulario={["VIP"]}
      />,
    );

    await user.click(await screen.findByRole("button", { name: "Tag color VIP" }));
    await user.click(await screen.findByRole("button", { name: "Purple" }));

    await waitFor(() =>
      expect(apiClient.post).toHaveBeenCalledWith("/api/v1/tags/vocabulario", {
        acao: "definir_cor",
        tag: "VIP",
        destino: null,
        cor: PURPLE,
      }),
    );
  });

  it("agent: no color trigger and the suggestion enters the contact directly", async () => {
    state.papel = "agent";
    const user = userEvent.setup();
    wrap(
      <EditContactDialog
        contact={{ ...CONTACT, tags: [] }}
        open
        onOpenChange={vi.fn()}
        vocabulario={["VIP"]}
      />,
    );

    expect(screen.queryByRole("button", { name: /^Tag color/ })).toBeNull();

    await user.click(await screen.findByTestId("sugestao-vip"));
    expect(await screen.findByRole("button", { name: "Remove tag VIP" })).toBeInTheDocument();
    expect(screen.queryByRole("button", { name: "Add tag" })).toBeNull();
    expect(apiClient.post).not.toHaveBeenCalled();
  });
});

describe("NewContactDialog — a new contact also starts with a colored tag", () => {
  it("The suggestion is colored and the selected tag enters the creation payload", async () => {
    const user = userEvent.setup();
    wrap(<NewContactDialog open onOpenChange={vi.fn()} />);

    await user.type(screen.getByLabelText("Email"), "joana@exemplo.com");
    const suggestionLocal2 = await screen.findByTestId("sugestao-vip");
    await waitFor(() => expect(sameColor(suggestionLocal2, BLUE)).toBe(true));

    await user.click(suggestionLocal2);
    await user.click(await screen.findByRole("button", { name: "Purple" }));
    await user.click(confirmPalette());
    await user.click(screen.getByRole("button", { name: "Create contact" }));

    await waitFor(() =>
      expect(mutateCreate).toHaveBeenCalledWith(expect.objectContaining({ tags: ["vip"] })),
    );
    expect(apiClient.post).toHaveBeenCalledWith("/api/v1/tags/vocabulario", {
      acao: "definir_cor",
      tag: "vip",
      destino: null,
      cor: PURPLE,
    });
  });

  it("agent: a typed tag not confirmed with Enter enters creation", async () => {
    state.papel = "agent";
    const user = userEvent.setup();
    wrap(<NewContactDialog open onOpenChange={vi.fn()} />);

    await user.type(screen.getByLabelText("Email"), "joana@exemplo.com");
    await user.type(field(), "recompra");
    await user.click(screen.getByRole("button", { name: "Create contact" }));

    await waitFor(() =>
      expect(mutateCreate).toHaveBeenCalledWith(expect.objectContaining({ tags: ["recompra"] })),
    );
  });

  it("Closing without creating discards typed tags instead of leaking them to the next contact", async () => {
    state.papel = "agent";
    const user = userEvent.setup();
    const { rerender } = wrap(<NewContactDialog open onOpenChange={vi.fn()} />);
    const qc = new QueryClient();
    const remount = (open: boolean) =>
      rerender(
        <QueryClientProvider client={qc}>
          <ProvedorDeCoresDasEtiquetas>
            <NewContactDialog open={open} onOpenChange={vi.fn()} />
          </ProvedorDeCoresDasEtiquetas>
        </QueryClientProvider>,
      );

    await user.type(field(), "recompra");
    remount(false);
    remount(true);
    await user.type(screen.getByLabelText("Email"), "joana@exemplo.com");
    await user.click(screen.getByRole("button", { name: "Create contact" }));

    await waitFor(() => expect(mutateCreate).toHaveBeenCalled());
    expect(mutateCreate).toHaveBeenCalledWith(expect.not.objectContaining({ tags: expect.anything() }));
  });
});
