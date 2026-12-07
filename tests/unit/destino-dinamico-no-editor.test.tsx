import { afterEach, beforeAll, describe, expect, it, vi } from "vitest";
import React from "react";
import { cleanup, render, screen, within } from "@testing-library/react";
import { QueryClient, QueryClientProvider } from "@tanstack/react-query";

vi.mock("@/lib/api/client", () => ({
  apiClient: { get: vi.fn(), post: vi.fn(), patch: vi.fn(), put: vi.fn(), del: vi.fn() },
}));

import { apiClient } from "@/lib/api/client";
import { translate } from "@/lib/i18n/dicionario";
import { ActionConfigForm, type ActionItem } from "@/app/app/webhooks/_components/ActionConfigForm";
import { AttendantDescription } from "@/app/app/webhooks/automacoes/[id]/_components/CaixaDaAutomacao";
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

const WITH_FALLBACK_FIXED: ActionItem = {
  type: "assign_owner",
  config: {
    modo: "destino",
    destinos: ["responsavel_do_negocio", "dono_da_carteira"],
    fallback: { modo: "fixo", user_id: ANA },
  },
};

const WITH_FALLBACK_ROTATION: ActionItem = {
  type: "assign_owner",
  config: {
    modo: "destino",
    destinos: ["dono_da_carteira"],
    fallback: {
      modo: "rodizio",
      fila: [
        { user_id: ANA, pausado: false },
        { user_id: BETO, pausado: true },
      ],
    },
  },
};

function build(action: ActionItem) {
  const customer = new QueryClient({ defaultOptions: { queries: { retry: false } } });
  return render(
    <QueryClientProvider client={customer}>
      <ActionConfigForm action={action} onChange={() => undefined} />
    </QueryClientProvider>,
  );
}

describe("dynamic target in editor", () => {
  it("the two destinations appear in the order of the attempt, and only those linked are marked", async () => {
    vi.mocked(apiClient.get).mockResolvedValue({ data: MEMBERS } as never);
    build(WITH_FALLBACK_FIXED);

    const list = screen.getByTestId("destinos-do-atribuir");
    const destinations = within(list).getAllByTestId("destino-do-atribuir");
    expect(destinations).toHaveLength(2);

    expect(destinations[0]!.textContent).toContain("Deal owner");
    expect(destinations[1]!.textContent).toContain("Contact's portfolio owner");

    const brands = destinations.map((d) => within(d).getByRole("switch").getAttribute("aria-checked"));
    expect(brands).toEqual(["true", "true"]);


    expect(await screen.findByText("Ana Souza")).toBeTruthy();
  });


  it("with only one destination, it cannot be turned off: the rule would run out of things to try", async () => {
    vi.mocked(apiClient.get).mockResolvedValue({ data: MEMBERS } as never);
    build(WITH_FALLBACK_ROTATION);

    const destinations = within(screen.getByTestId("destinos-do-atribuir")).getAllByTestId("destino-do-atribuir");
    const responsible = within(destinations[0]!).getByRole("switch");
    const portfolio = within(destinations[1]!).getByRole("switch");
    expect(responsible.getAttribute("aria-checked")).toBe("false");
    expect(responsible.hasAttribute("disabled")).toBe(false);
    expect(portfolio.getAttribute("aria-checked")).toBe("true");
    expect(portfolio.hasAttribute("disabled")).toBe(true);
  });

  it("the round-robin fallback uses the SAME editor as the queue, with the title saying where it is from", async () => {
    vi.mocked(apiClient.get).mockResolvedValue({ data: MEMBERS } as never);
    build(WITH_FALLBACK_ROTATION);

    const queue = screen.getByTestId("fila-do-rodizio");
    expect(await within(queue).findByText("Ana Souza")).toBeTruthy();
    expect(within(queue).getByText("Beto Lima")).toBeTruthy();
    expect(screen.getByText("Fallback round-robin queue")).toBeTruthy();

    expect(within(queue).getAllByRole("listitem")).toHaveLength(2);
  });
});

describe("the automation box describes the destination", () => {
  it("tells which destinations and who the rule counts on in fallback", async () => {
    vi.mocked(apiClient.get).mockResolvedValue({ data: MEMBERS } as never);
    const customer = new QueryClient({ defaultOptions: { queries: { retry: false } } });
    render(
      <QueryClientProvider client={customer}>
        <AttendantDescription config={WITH_FALLBACK_FIXED.config as unknown as Record<string, unknown>} />
      </QueryClientProvider>,
    );

    expect(await screen.findByText(/Deal owner · Contact's portfolio owner/)).toBeTruthy();

    expect(await screen.findByText(/Ana Souza/)).toBeTruthy();
  });
});
