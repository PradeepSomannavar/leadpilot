import { beforeEach, describe, expect, it, vi } from "vitest";
import { render, screen } from "@testing-library/react";
import userEvent from "@testing-library/user-event";
import { QueryClient, QueryClientProvider } from "@tanstack/react-query";

import { ContactTagsEditor } from "@/components/inbox/ContactTagsEditor";
import { ProvedorDeCoresDasEtiquetas } from "@/components/tags/CoresDasEtiquetas";

vi.mock("@/hooks/auth/AuthProvider", () => ({
  useAuth: () => ({ activeOrg: { orgId: "org-1" } }),
}));

const get = vi.fn();
vi.mock("@/lib/api/client", () => ({
  apiClient: { get: (...args: unknown[]) => get(...args), post: vi.fn(), patch: vi.fn() },
}));
const mutate = vi.fn();
vi.mock("@/hooks/contacts/useUpdateContact", () => ({
  useUpdateContact: () => ({ mutate, isPending: false }),
}));

const ORG = "org-1";

beforeEach(() => {
  get.mockReset();
  mutate.mockReset();
});

describe("ContactTagsEditor", () => {
  it("offers existing tags that the contact does not yet have, and clicking saves", async () => {
    get.mockResolvedValue({ data: ["google", "vip"] });
    const client = new QueryClient({ defaultOptions: { queries: { retry: false } } });
    render(
      <QueryClientProvider client={client}>
        <ContactTagsEditor entityId="c-1" orgId={ORG} tags={["vip"]} />
      </QueryClientProvider>,
    );

    const suggestion = await screen.findByRole("button", { name: "+ google" }, { timeout: 5000 });
    expect(get).toHaveBeenCalledWith("/api/v1/contact-tags");
    expect(screen.queryByRole("button", { name: "+ vip" })).toBeNull();

    await userEvent.click(suggestion);

    expect(mutate).toHaveBeenCalledWith({ tags: ["vip", "google"] });
  });

  it("Vocabulary tag in mixed case does not become a chip for those who already have it", async () => {
    get.mockResolvedValue({ data: ["VIP", "google"] });
    const client = new QueryClient({ defaultOptions: { queries: { retry: false } } });
    render(
      <QueryClientProvider client={client}>
        <ContactTagsEditor entityId="c-1" orgId={ORG} tags={["vip"]} />
      </QueryClientProvider>,
    );

    await screen.findByRole("button", { name: "+ google" }, { timeout: 5000 });
    expect(screen.queryByRole("button", { name: /\+ ?VIP/i })).toBeNull();
  });

  it("typing the variant of a tag that the contact already has does not save the second one", async () => {
    get.mockResolvedValue({ data: [] });
    const client = new QueryClient({ defaultOptions: { queries: { retry: false } } });
    render(
      <QueryClientProvider client={client}>
        <ContactTagsEditor entityId="c-1" orgId={ORG} tags={["VIP"]} />
      </QueryClientProvider>,
    );

    await userEvent.type(screen.getByLabelText("Add tag to contact"), "vip");
    await userEvent.click(screen.getByRole("button", { name: "Add tag" }));

    expect(mutate).not.toHaveBeenCalled();
  });

  it("contact with the tag in mixed case does not receive the tiny version chip", async () => {
    get.mockResolvedValue({ data: ["vip", "google"] });
    const client = new QueryClient({ defaultOptions: { queries: { retry: false } } });
    render(
      <QueryClientProvider client={client}>
        <ContactTagsEditor entityId="c-1" orgId={ORG} tags={["VIP"]} />
      </QueryClientProvider>,
    );

    await screen.findByRole("button", { name: "+ google" }, { timeout: 5000 });
    expect(screen.queryByRole("button", { name: /\+ ?vip/i })).toBeNull();
  });

  it("raw source list: the chip already shows the way the click records, just once", async () => {
    get.mockResolvedValue({ data: ["VIP", "vip", "Google "] });
    const client = new QueryClient({ defaultOptions: { queries: { retry: false } } });
    render(
      <QueryClientProvider client={client}>
        <ContactTagsEditor entityId="c-1" orgId={ORG} tags={["cliente"]} />
      </QueryClientProvider>,
    );

    const google = await screen.findByRole("button", { name: "+ google" }, { timeout: 5000 });
    expect(screen.getAllByRole("button", { name: /^\+ ?vip$/i })).toHaveLength(1);
    expect(screen.getByRole("button", { name: "+ vip" })).toBeTruthy();

    await userEvent.click(google);

    expect(mutate).toHaveBeenCalledWith({ tags: ["cliente", "google"] });
  });

  it("the suggestion shows the color of the label, and does not draw anything when it has no color", async () => {
    get.mockImplementation(async (url: string) =>
      url === "/api/v1/tags/cores"
        ? { data: [{ tag: "google", cor: "#e35537" }] }
        : { data: ["google", "vip"] },
    );
    const client = new QueryClient({ defaultOptions: { queries: { retry: false } } });
    render(
      <QueryClientProvider client={client}>
        <ProvedorDeCoresDasEtiquetas>
          <ContactTagsEditor entityId="c-1" orgId={ORG} tags={["cliente"]} />
        </ProvedorDeCoresDasEtiquetas>
      </QueryClientProvider>,
    );

    const google = await screen.findByRole("button", { name: "+ google" }, { timeout: 5000 });
    const point = google.querySelector('[data-ponto-da-etiqueta="google"]');
    expect(point).not.toBeNull();
    expect(point?.getAttribute("style") ?? "").toMatch(/rgb\(227,\s*85,\s*55\)|#e35537/i);



    const vip = screen.getByRole("button", { name: "+ vip" });
    expect(vip.querySelector("[data-ponto-da-etiqueta]")).toBeNull();
  });
});
