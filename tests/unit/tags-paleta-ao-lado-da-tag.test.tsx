import { type ReactNode } from "react";
import { cleanup, fireEvent, render, screen, waitFor } from "@testing-library/react";
import { QueryClient, QueryClientProvider } from "@tanstack/react-query";
import { afterEach, beforeEach, describe, expect, it, vi } from "vitest";


const session = vi.hoisted(() => ({ papel: "manager" as string }));
vi.mock("@/hooks/auth/AuthProvider", () => ({
  useAuth: () => ({ activeOrg: { orgId: "org-1", role: session.papel } }),
}));

const gets = vi.hoisted(() => vi.fn());
const posts = vi.hoisted(() => vi.fn());
vi.mock("@/lib/api/client", () => ({
  apiClient: {
    get: (...args: unknown[]) => gets(...args),
    post: (...args: unknown[]) => posts(...args),
    patch: vi.fn(),
  },
}));



const vocabulary = vi.hoisted(() => ({ cor: "#0091ff" as string | null }));

const mutate = vi.hoisted(() => vi.fn());
vi.mock("@/hooks/contacts/useUpdateContact", () => ({
  useUpdateContact: () => ({ mutate, isPending: false }),
}));
vi.mock("@/hooks/inbox/useConversationTags", () => ({
  useUpdateConversationTags: () => ({ mutate, isPending: false }),
  useConversationTagVocabulary: () => ({ data: [] }),
}));

import { ContactTagsEditor } from "@/components/inbox/ContactTagsEditor";
import { ConversationTagsEditor } from "@/components/inbox/ConversationTagsEditor";
import { ProvedorDeCoresDasEtiquetas } from "@/components/tags/CoresDasEtiquetas";

const pintado = (el: HTMLElement) => (el.getAttribute("style") ?? "").replace(/\s/g, "");
const readingsOfColors = () =>
  gets.mock.calls.filter(([url]) => url === "/api/v1/tags/cores").length;

function build(element: ReactNode) {
  const client = new QueryClient({ defaultOptions: { queries: { retry: false } } });
  render(
    <QueryClientProvider client={client}>
      <ProvedorDeCoresDasEtiquetas>{element}</ProvedorDeCoresDasEtiquetas>
    </QueryClientProvider>,
  );
}

beforeEach(() => {
  session.papel = "manager";
  vocabulary.cor = "#0091ff";
  mutate.mockReset();
  posts.mockReset();
  gets.mockReset();
  posts.mockImplementation(async (urlLocal: string, body?: { acao?: string; cor?: string | null }) => {
    if (body?.acao === "definir_cor") vocabulary.cor = body.cor ?? null;
    return { data: { alterou: true } };
  });
  gets.mockImplementation(async (url: string) =>
    url === "/api/v1/tags/cores"
      ? { data: vocabulary.cor ? [{ tag: "vip", cor: vocabulary.cor }] : [] }
      : { data: ["google"] },
  );
});

afterEach(() => cleanup());

describe("palette next to the gift tag (#2771)", () => {
  it("⭐ in the CONTACT editor: choosing a tone records `definir_cor` and repaints it instantly", async () => {
    build(<ContactTagsEditor entityId="c-1" orgId="org-1" tags={["vip"]} />);


    const trigger = await screen.findByRole("button", { name: "Tag color vip" }, { timeout: 5000 });
    fireEvent.click(trigger);
    fireEvent.click(await screen.findByRole("button", { name: "Amber" }));

    await waitFor(() =>
      expect(posts).toHaveBeenCalledWith("/api/v1/tags/vocabulario", {
        acao: "definir_cor",
        tag: "vip",
        destino: null,
        cor: "#ffb224",
      }),
    );



    await waitFor(() => expect(readingsOfColors()).toBeGreaterThan(1), { timeout: 4000 });
    await waitFor(
      () => expect(screen.getAllByText("vip").some((el) => pintado(el).match(/rgb\(255,\s*178,\s*36\)|#ffb224/i))).toBe(true),
      { timeout: 4000 },
    );
  });

  it("in the CONVERSA editor, the same trigger and the same route", async () => {
    build(<ConversationTagsEditor conversationId="cv-1" orgId="org-1" tags={["vip"]} />);

    const trigger = await screen.findByRole("button", { name: "Tag color vip" }, { timeout: 5000 });
    fireEvent.click(trigger);
    fireEvent.click(await screen.findByRole("button", { name: "Indigo" }));

    await waitFor(() =>
      expect(posts).toHaveBeenCalledWith("/api/v1/tags/vocabulario", {
        acao: "definir_cor",
        tag: "vip",
        destino: null,
        cor: "#3e63dd",
      }),
    );
  });

  it("agent doesn't see the trigger — the route would require manager + MFA (#2718, decision A)", async () => {
    session.papel = "agent";
    build(<ContactTagsEditor entityId="c-1" orgId="org-1" tags={["vip"]} />);



    await waitFor(() => expect(gets).toHaveBeenCalledWith("/api/v1/contact-tags"), { timeout: 5000 });
    expect(screen.queryByRole("button", { name: /Tag color/ })).toBeNull();
    expect(posts).not.toHaveBeenCalled();
  });
});
