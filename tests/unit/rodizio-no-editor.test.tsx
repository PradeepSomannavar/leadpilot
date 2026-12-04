import { afterEach, beforeAll, describe, expect, it, vi } from "vitest";
import React from "react";
import { cleanup, render, screen, within } from "@testing-library/react";
import { QueryClient, QueryClientProvider } from "@tanstack/react-query";

vi.mock("@/lib/api/client", () => ({
  apiClient: { get: vi.fn(), post: vi.fn(), patch: vi.fn(), put: vi.fn(), del: vi.fn() },
}));

import { apiClient } from "@/lib/api/client";
import { ActionConfigForm, type ActionItem } from "@/app/app/webhooks/_components/ActionConfigForm";
import type { AssignableMember } from "@/hooks/inbox/useAssignableMembers";

afterEach(() => {
  cleanup();
  vi.mocked(apiClient.get).mockReset();
});

beforeAll(() => {
  const proto = window.HTMLElement.prototype as unknown as Record<string, unknown>;
  proto.hasPointerCapture ??= () => false;
  proto.scrollIntoView ??= () => undefined;
});

const ANA = "c405a1bb-0000-4000-8000-000000000001";
const BETO = "d7e2f9aa-0000-4000-8000-000000000002";
const MEMBERS: AssignableMember[] = [
  { user_id: ANA, role: "agent", full_name: "Ana Souza" },
  { user_id: BETO, role: "agent", full_name: "Beto Lima" },
];

const ROTATION: ActionItem = {
  type: "assign_owner",
  config: {
    modo: "rodizio",
    fila: [
      { user_id: ANA, pausado: false },
      { user_id: BETO, pausado: true },
    ],
  },
};


function membersUntil() {
  let responder: (m: AssignableMember[]) => void = () => undefined;
  vi.mocked(apiClient.get).mockImplementation(
    () =>
      new Promise((ok) => {
        responder = (m) => ok({ data: m } as never);
      }) as never,
  );
  return (m: AssignableMember[]) => responder(m);
}

function build() {
  const customer = new QueryClient({ defaultOptions: { queries: { retry: false } } });
  return render(
    <QueryClientProvider client={customer}>
      <ActionConfigForm action={ROTATION} onChange={() => undefined} />
    </QueryClientProvider>,
  );
}

describe("rotation queue in the editor", () => {
  it("while members load, shows skeleton — never the beginning of the user_id", async () => {
    const responder = membersUntil();
    build();

    const queue = screen.getByTestId("fila-do-rodizio");
    expect(queue.getAttribute("aria-busy")).toBe("true");
    expect(queue.querySelectorAll("[data-esqueleto]")).toHaveLength(2);
    expect(queue.textContent).not.toContain(ANA.slice(0, 8));
    expect(queue.textContent).not.toContain(BETO.slice(0, 8));

    responder(MEMBERS);

    expect(await within(queue).findByText("Ana Souza")).toBeTruthy();
    expect(within(queue).getByText("Beto Lima")).toBeTruthy();
    expect(queue.querySelectorAll("[data-esqueleto]")).toHaveLength(0);
    expect(queue.getAttribute("aria-busy")).toBe("false");
  });

  it("name and 'paused' label are in their own group; the buttons, outside of it, can break the line", async () => {
    vi.mocked(apiClient.get).mockResolvedValue({ data: MEMBERS } as never);
    build();

    const queue = screen.getByTestId("fila-do-rodizio");
    await within(queue).findByText("Ana Souza");
    const items = within(queue).getAllByRole("listitem");
    expect(items).toHaveLength(2);

    for (const item of items) {
      expect(item.className).toContain("flex-wrap");
      const group = within(item).getByTestId("pessoa-da-fila");

      expect(within(group).queryAllByRole("button")).toHaveLength(0);
      expect(within(item).getAllByRole("button")).toHaveLength(4);
    }

    const groupDoBeto = within(items[1]!).getByTestId("pessoa-da-fila");
    expect(within(groupDoBeto).getByText("Beto Lima")).toBeTruthy();
    expect(within(groupDoBeto).getByText("paused")).toBeTruthy();
  });
});
