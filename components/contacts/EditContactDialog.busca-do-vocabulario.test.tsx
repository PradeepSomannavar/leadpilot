import { render, screen, waitFor } from "@testing-library/react";
import userEvent from "@testing-library/user-event";
import { QueryClient, QueryClientProvider } from "@tanstack/react-query";
import type { ReactNode } from "react";
import { afterEach, beforeEach, describe, expect, it, vi } from "vitest";

import { apiClient } from "@/lib/api/client";
import { ProvedorDeCoresDasEtiquetas } from "@/components/tags/CoresDasEtiquetas";
import { EditContactDialog } from "@/components/contacts/EditContactDialog";
import type { Contact } from "@/lib/types/contacts";

const mutateUpdate = vi.hoisted(() => vi.fn(async () => ({ data: { contact: null } })));

const state = vi.hoisted(() => ({ papel: "manager" as string, falhaNoVocabulario: false }));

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
  useUpdateContact: () => ({ mutateAsync: mutateUpdate, isPending: false }),
}));
vi.mock("@/lib/api/client", () => ({
  apiClient: {
    get: vi.fn(async (url: unknown) => {
      const target = String(url);
      if (target.includes("/api/v1/tags/cores")) {
        return { data: [{ tag: "cliente diamante", cor: "#0091ff" }] };
      }
      if (target.includes("busca=")) {
        if (state.falhaNoVocabulario) throw new Error("500");
        const search = decodeURIComponent(target.split("busca=")[1] ?? "");
        return { data: search.includes("diam") ? ["cliente diamante"] : [] };
      }
      if (state.falhaNoVocabulario) throw new Error("500");
      return { data: ["vip"] };
    }),
    post: vi.fn().mockResolvedValue({}),
    patch: vi.fn().mockResolvedValue({}),
    delete: vi.fn().mockResolvedValue({}),
  },
}));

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

const field = () => screen.getByLabelText("Add tag");
const suggestion = (tag: string) => screen.queryByRole("button", { name: `Add tag: ${tag}` });

function sameColor(el: HTMLElement | null, hex: string): boolean {
  if (!el) return false;
  const n = Number.parseInt(hex.replace("#", ""), 16);
  const expected = `rgb(${(n >> 16) & 255}, ${(n >> 8) & 255}, ${n & 255})`;
  return window.getComputedStyle(el).backgroundColor === expected;
}

const CONTACT = {
  id: "ct-3144",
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
  tags: ["vip"],
  source: "manual",
  source_metadata: {},
  custom_fields: {},
  created_at: "2026-09-14T10:00:00.000Z",
  updated_at: "2026-09-14T10:00:00.000Z",
  last_activity_at: null,
  first_service_at: null,
  ai_opt_out: false,
} satisfies Contact;

const WITHOUT_TAG = { ...CONTACT, id: "ct-3144-sem-tag", tags: [] } satisfies Contact;

beforeEach(() => {
  state.papel = "manager";
  state.falhaNoVocabulario = false;
  vi.clearAllMocks();
});

afterEach(() => {
  vi.unstubAllGlobals();
});

describe("The record queries curated vocabulary, like the Inbox (issue #3144)", () => {
  it("A tag present only in curated vocabulary appears as a suggestion", async () => {
    const user = userEvent.setup();
    wrap(
      <EditContactDialog contact={CONTACT} open onOpenChange={vi.fn()} vocabulario={["vip"]} />,
    );

    expect(suggestion("cliente diamante")).toBeNull();
    await user.type(field(), "diam");

    await waitFor(() =>
      expect(apiClient.get).toHaveBeenCalledWith(
        expect.stringContaining("/api/v1/contact-tags?busca=diam"),
        expect.anything(),
      ),
    );
    const found = await screen.findByRole("button", {
      name: "Add tag: cliente diamante",
    });
    await waitFor(() => expect(sameColor(found, "#0091ff")).toBe(true));
  });

  it("Choosing a suggestion saves the vocabulary spelling in the contact PATCH", async () => {
    state.papel = "agent";
    const user = userEvent.setup();
    wrap(
      <EditContactDialog contact={CONTACT} open onOpenChange={vi.fn()} vocabulario={["vip"]} />,
    );

    await user.type(field(), "diam");
    await user.click(await screen.findByRole("button", { name: "Add tag: cliente diamante" }));
    await user.click(screen.getByRole("button", { name: "Save" }));

    await waitFor(() =>
      expect(mutateUpdate).toHaveBeenCalledWith(
        expect.objectContaining({ tags: ["vip", "cliente diamante"] }),
      ),
    );
  });

  it("A tag already on the contact is not suggested again", async () => {
    const user = userEvent.setup();
    wrap(
      <EditContactDialog contact={CONTACT} open onOpenChange={vi.fn()} vocabulario={["vip"]} />,
    );

    await user.type(field(), "vip");
    await waitFor(() =>
      expect(apiClient.get).toHaveBeenCalledWith(
        expect.stringContaining("/api/v1/contact-tags?busca=vip"),
        expect.anything(),
      ),
    );
    expect(suggestion("vip")).toBeNull();
  });

  it("A contact without tags keeps working", async () => {
    state.papel = "agent";
    const user = userEvent.setup();
    wrap(
      <EditContactDialog contact={WITHOUT_TAG} open onOpenChange={vi.fn()} vocabulario={["vip"]} />,
    );

    expect(screen.getByText("No tags on this contact.")).toBeTruthy();
    await user.type(field(), "diam");
    await user.click(await screen.findByRole("button", { name: "Add tag: cliente diamante" }));
    expect(screen.getByRole("button", { name: "Remove tag cliente diamante" })).toBeTruthy();
  });

  it("Vocabulary read failure appears in the record, like the Inbox", async () => {
    state.falhaNoVocabulario = true;
    wrap(
      <EditContactDialog contact={CONTACT} open onOpenChange={vi.fn()} vocabulario={null} />,
    );

    expect(await screen.findByText("We couldn't load the tags.")).toBeTruthy();
  });
});
