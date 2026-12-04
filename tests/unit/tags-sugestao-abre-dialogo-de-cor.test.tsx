import { beforeEach, describe, expect, it, vi } from "vitest";
import { act, render, screen, waitFor, within } from "@testing-library/react";
import userEvent from "@testing-library/user-event";
import { QueryClient, QueryClientProvider } from "@tanstack/react-query";

import { ContactTagsEditor } from "@/components/inbox/ContactTagsEditor";
import { ConversationTagsEditor } from "@/components/inbox/ConversationTagsEditor";
import { ProvedorDeCoresDasEtiquetas } from "@/components/tags/CoresDasEtiquetas";

const state = vi.hoisted(() => ({ papel: "manager" }));
vi.mock("@/hooks/auth/AuthProvider", () => ({
  useAuth: () => ({ activeOrg: { orgId: "org-1", role: state.papel } }),
}));

const get = vi.fn();
vi.mock("@/lib/api/client", () => ({
  apiClient: { get: (...args: unknown[]) => get(...args), post: vi.fn(), patch: vi.fn() },
}));
const mutate = vi.fn();
vi.mock("@/hooks/contacts/useUpdateContact", () => ({
  useUpdateContact: () => ({ mutate, isPending: false }),
}));


const mutateConversation = vi.fn();
vi.mock("@/hooks/inbox/useConversationTags", () => ({
  useUpdateConversationTags: () => ({ mutate: mutateConversation, isPending: false }),
  useConversationTagVocabulary: () => ({ data: ["google", "vip"] }),
}));
const setColor = vi.fn();
vi.mock("@/hooks/tags/useDefinirCorDaEtiqueta", () => ({
  useDefinirCorDaEtiqueta: () => ({ definirCor: setColor }),
}));

const ORG = "org-1";
const dialog = () => screen.getByRole("dialog");

function build(tags: string[] = ["vip"]) {
  const client = new QueryClient({ defaultOptions: { queries: { retry: false } } });
  render(
    <QueryClientProvider client={client}>
      <ProvedorDeCoresDasEtiquetas>
        <ContactTagsEditor entityId="c-1" orgId={ORG} tags={tags} />
      </ProvedorDeCoresDasEtiquetas>
    </QueryClientProvider>,
  );
}

beforeEach(() => {
  get.mockReset();
  mutate.mockReset();
  mutateConversation.mockReset();
  setColor.mockReset();
  state.papel = "manager";

  get.mockImplementation(async (url: string) =>
    url === "/api/v1/tags/cores" ? { data: [] } : { data: ["google", "vip"] },
  );
});

describe("label suggestion — dialog before sending", () => {
  it("clicking on the suggestion OPENS the dialog and still DOES NOT save the tag", async () => {
    build();

    const suggestion = await screen.findByRole("button", { name: "+ google" }, { timeout: 5000 });
    await userEvent.click(suggestion);

    expect(dialog()).toBeTruthy();
    expect(mutate).not.toHaveBeenCalled();
  });

  it("confirm saves the tag AND defines the chosen tone in the vocabulary", async () => {
    build();

    const suggestion = await screen.findByRole("button", { name: "+ google" }, { timeout: 5000 });
    await userEvent.click(suggestion);

    const box = dialog();
    await userEvent.click(within(box).getByRole("button", { name: "Indigo" }));
    await userEvent.click(within(box).getByRole("button", { name: "Add tag" }));

    expect(mutate).toHaveBeenCalledWith({ tags: ["vip", "google"] });


    expect(setColor).toHaveBeenCalledWith("google", "#3e63dd");
    expect(screen.queryByRole("dialog")).toBeNull();
  });

  it("cancel does not record anything and closes the dialog", async () => {
    build();

    const suggestion = await screen.findByRole("button", { name: "+ google" }, { timeout: 5000 });
    await userEvent.click(suggestion);

    await userEvent.click(within(dialog()).getByRole("button", { name: "Cancel" }));

    expect(mutate).not.toHaveBeenCalled();
    expect(setColor).not.toHaveBeenCalled();
    expect(screen.queryByRole("dialog")).toBeNull();
  });

  it("opens with the tone that the suggestion ALREADY has in the pre-marked vocabulary", async () => {


    get.mockImplementation(async (url: string) =>
      url === "/api/v1/tags/cores"
        ? { data: [{ tag: "google", cor: "#3e63dd" }] }
        : { data: ["google", "vip"] },
    );
    build();

    const suggestion = await screen.findByRole("button", { name: "+ google" }, { timeout: 5000 });
    await userEvent.click(suggestion);

    const box = dialog();
    expect(within(box).getByRole("button", { name: "Indigo" }).getAttribute("aria-pressed")).toBe("true");
  });

  it("No color on colored suggestion erases color from vocabulary", async () => {


    get.mockImplementation(async (url: string) =>
      url === "/api/v1/tags/cores"
        ? { data: [{ tag: "google", cor: "#3e63dd" }] }
        : { data: ["google", "vip"] },
    );
    build();
    await userEvent.click(await screen.findByRole("button", { name: "+ google" }, { timeout: 5000 }));
    const box = dialog();
    await userEvent.click(within(box).getByRole("button", { name: "No color" }));
    await userEvent.click(within(box).getByRole("button", { name: "Add tag" }));
    expect(mutate).toHaveBeenCalledWith({ tags: ["vip", "google"] });
    expect(setColor).toHaveBeenCalledWith("google", null);
  });

  it("No color on colored suggestion shows preview WITHOUT color", async () => {


    get.mockImplementation(async (url: string) =>
      url === "/api/v1/tags/cores"
        ? { data: [{ tag: "google", cor: "#3e63dd" }] }
        : { data: ["google", "vip"] },
    );
    build();
    await userEvent.click(await screen.findByRole("button", { name: "+ google" }, { timeout: 5000 }));
    const box = dialog();
    expect(within(box).getByText("google").style.backgroundColor).not.toBe("");
    await userEvent.click(within(box).getByRole("button", { name: "No color" }));
    expect(within(box).getByText("google").style.backgroundColor).toBe("");
  });

  it("confirming the already marked tone saves the tag without re-recording the color", async () => {
    get.mockImplementation(async (url: string) =>
      url === "/api/v1/tags/cores"
        ? { data: [{ tag: "google", cor: "#3e63dd" }] }
        : { data: ["google", "vip"] },
    );
    build();
    await userEvent.click(await screen.findByRole("button", { name: "+ google" }, { timeout: 5000 }));
    await userEvent.click(within(dialog()).getByRole("button", { name: "Add tag" }));
    expect(mutate).toHaveBeenCalledWith({ tags: ["vip", "google"] });
    expect(setColor).not.toHaveBeenCalled();
  });

  it("color that arrives AFTER the dialog opens is not erased by the No color the manager saw", async () => {
    let releaseColors: (v: unknown) => void = () => {};
    get.mockImplementation((url: string) =>
      url === "/api/v1/tags/cores"
        ? new Promise((resolve) => {
            releaseColors = resolve;
          })
        : Promise.resolve({ data: ["google", "vip"] }),
    );
    build();
    await userEvent.click(await screen.findByRole("button", { name: "+ google" }, { timeout: 5000 }));
    const box = dialog();
    expect(within(box).getByRole("button", { name: "No color" }).getAttribute("aria-pressed")).toBe("true");

    await act(async () => releaseColors({ data: [{ tag: "google", cor: "#3e63dd" }] }));
    await waitFor(() =>
      expect(document.querySelector('[data-ponto-da-etiqueta="google"]')).not.toBeNull(),
    );

    await userEvent.click(within(box).getByRole("button", { name: "Add tag" }));
    expect(mutate).toHaveBeenCalledWith({ tags: ["vip", "google"] });
    expect(setColor).not.toHaveBeenCalled();
  });

  it("without permission the click continues straight — the route would refuse the dialog", async () => {
    state.papel = "agent";
    build();

    const suggestion = await screen.findByRole("button", { name: "+ google" }, { timeout: 5000 });
    await userEvent.click(suggestion);



    expect(screen.queryByRole("dialog")).toBeNull();
    expect(mutate).toHaveBeenCalledWith({ tags: ["vip", "google"] });
  });
});

describe("etiquette suggestion in the CONVERSA editor", () => {
  it("opens the dialog, does not record on click, and confirm records with the chosen tone", async () => {
    const client = new QueryClient({ defaultOptions: { queries: { retry: false } } });
    render(
      <QueryClientProvider client={client}>
        <ProvedorDeCoresDasEtiquetas>
          <ConversationTagsEditor conversationId="conv-1" orgId={ORG} tags={["vip"]} />
        </ProvedorDeCoresDasEtiquetas>
      </QueryClientProvider>,
    );

    await userEvent.click(await screen.findByRole("button", { name: "+ google" }, { timeout: 5000 }));
    expect(mutateConversation).not.toHaveBeenCalled();

    const box = dialog();
    await userEvent.click(within(box).getByRole("button", { name: "Indigo" }));
    await userEvent.click(within(box).getByRole("button", { name: "Add tag" }));

    expect(mutateConversation).toHaveBeenCalledWith({ conversation_id: "conv-1", tags: ["vip", "google"] });
    expect(setColor).toHaveBeenCalledWith("google", "#3e63dd");
    expect(screen.queryByRole("dialog")).toBeNull();
  });
});
