import { type ReactNode } from "react";
import { QueryClient, QueryClientProvider } from "@tanstack/react-query";
import { cleanup, render, screen, waitFor } from "@testing-library/react";
import userEvent from "@testing-library/user-event";
import { afterEach, beforeEach, describe, expect, it, vi } from "vitest";

import { ContactTagsEditor } from "@/components/inbox/ContactTagsEditor";


const session = vi.hoisted(() => ({ papel: "manager" as string }));
vi.mock("@/hooks/auth/AuthProvider", () => ({
  useAuth: () => ({ activeOrg: { orgId: "org-1", role: session.papel } }),
}));

const patch = vi.hoisted(() => vi.fn());
const get = vi.hoisted(() => vi.fn());
vi.mock("@/lib/api/client", () => ({
  apiClient: {
    get: (...args: unknown[]) => get(...args),
    patch: (...args: unknown[]) => patch(...args),
    post: vi.fn(),
  },
}));
vi.mock("sonner", () => ({
  toast: { error: vi.fn(), success: vi.fn(), warning: vi.fn() },
}));

const ORG = "org-1";

function build(ui: ReactNode) {
  const client = new QueryClient({
    defaultOptions: { queries: { retry: false }, mutations: { retry: false } },
  });
  return render(<QueryClientProvider client={client}>{ui}</QueryClientProvider>);
}


const urlsCalls = () => patch.mock.calls.map(([url]) => String(url));

beforeEach(() => {
  session.papel = "manager";
  patch.mockReset();
  get.mockReset();
  patch.mockResolvedValue({ data: {} });
  get.mockResolvedValue({ data: [] });
});
afterEach(cleanup);

describe("ContactTagsEditor in the BUSINESS context (#2979)", () => {
  it("⭐ typing a tag on the deal writes it to /api/v1/leads/{id} — never to the contact", async () => {
    build(
      <ContactTagsEditor
        entityType="lead"
        entityId="l-9"
        pipelineId="p-4"
        orgId={ORG}
        tags={[]}
      />,
    );



    await userEvent.type(screen.getByLabelText("Add tag to the deal"), "recompra");
    await userEvent.click(screen.getByRole("button", { name: "Add tag" }));

    await waitFor(() => expect(patch).toHaveBeenCalledTimes(1));
    expect(patch).toHaveBeenCalledWith("/api/v1/leads/l-9", { tags: ["recompra"] });

    expect(urlsCalls().some((u) => u.startsWith("/api/v1/contacts/"))).toBe(false);
  });

  it("CONTROL in Inbox: without entityType the editor continues recording in the contact", async () => {
    build(<ContactTagsEditor entityId="c-9" orgId={ORG} tags={[]} />);

    await userEvent.type(screen.getByLabelText("Add tag to contact"), "vip");
    await userEvent.click(screen.getByRole("button", { name: "Add tag" }));

    await waitFor(() => expect(patch).toHaveBeenCalledTimes(1));
    expect(patch).toHaveBeenCalledWith("/api/v1/contacts/c-9", { tags: ["vip"] });
    expect(urlsCalls().some((u) => u.startsWith("/api/v1/leads/"))).toBe(false);
  });

  it("clicking on the vocabulary suggestion, in business, also goes to business", async () => {


    session.papel = "agent";
    get.mockResolvedValue({ data: ["vip"] });
    build(
      <ContactTagsEditor
        entityType="lead"
        entityId="l-9"
        pipelineId="p-4"
        orgId={ORG}
        tags={["cliente"]}
      />,
    );

    const suggestion = await screen.findByRole("button", { name: "+ vip" }, { timeout: 5000 });
    await userEvent.click(suggestion);

    await waitFor(() =>
      expect(patch).toHaveBeenCalledWith("/api/v1/leads/l-9", { tags: ["cliente", "vip"] }),
    );
    expect(urlsCalls().some((u) => u.startsWith("/api/v1/contacts/"))).toBe(false);
  });

  it("removing the business tag sends the list without it to the business route", async () => {
    build(
      <ContactTagsEditor
        entityType="lead"
        entityId="l-9"
        pipelineId="p-4"
        orgId={ORG}
        tags={["recompra", "vip"]}
      />,
    );

    await userEvent.click(screen.getByRole("button", { name: "Remove tag recompra" }));

    await waitFor(() => expect(patch).toHaveBeenCalledWith("/api/v1/leads/l-9", { tags: ["vip"] }));
    expect(urlsCalls().some((u) => u.startsWith("/api/v1/contacts/"))).toBe(false);
  });
});
