// components/kanban/RevisaoDoDocumento.test.tsx
import { render, screen, waitFor } from "@testing-library/react";
import userEvent from "@testing-library/user-event";
import { afterEach, beforeEach, describe, expect, it, vi } from "vitest";

import { RevisaoDoDocumento } from "./RevisaoDoDocumento";

const PROPOSAL = {
  id: "p1",
  campo: "localizador",
  rotulo: "Localizador",
  tipo: "text",
  valor_atual: null,
  valor_proposto: "ABC123",
  trecho: "Localizador: ABC123 — confirmação da reserva",
  documento: { id: "a1", nome: "voucher.pdf", url: "/api/v1/leads/l1/attachments/a1/media" },
  expires_at: "2099-01-01T00:00:00.000Z",
};

function respondsJson(body: unknown, ok = true, status = 200) {
  return Promise.resolve({
    ok,
    status,
    json: () => Promise.resolve(body),
  } as Response);
}

describe("Document review on the card (#3316)", () => {
  beforeEach(() => {
    vi.restoreAllMocks();
  });

  afterEach(() => {
    vi.restoreAllMocks();
  });

  it("⭐ Shows proposed value, current value, source EXCERPT and document", async () => {
    vi.stubGlobal(
      "fetch",
      vi.fn(() => respondsJson({ data: { propostas: [PROPOSAL] } })),
    );

    render(<RevisaoDoDocumento leadId="l1" podeDecidir />);

    expect(await screen.findByText("ABC123")).toBeInTheDocument();
    expect(screen.getByText(/today:/)).toBeInTheDocument();
    expect(screen.getByText(/Localizador: ABC123/)).toBeInTheDocument();
    expect(screen.getByRole("link", { name: /Open the document/ })).toHaveAttribute(
      "href",
      "/api/v1/leads/l1/attachments/a1/media",
    );
    expect(screen.getByText(/Nothing has been saved to the card yet\./)).toBeInTheDocument();
  });

  it("With nothing pending, the section does NOT exist — empty sections teach users to ignore space", async () => {
    vi.stubGlobal("fetch", vi.fn(() => respondsJson({ data: { propostas: [] } })));

    const { container } = render(<RevisaoDoDocumento leadId="l1" podeDecidir />);

    await waitFor(() => expect(vi.mocked(fetch)).toHaveBeenCalled());
    expect(container.querySelector('[data-peca="revisao-do-documento"]')).toBeNull();
  });

  it("Accept-and-save sends the decision WITHOUT `valor` — accepting is not correcting", async () => {
    const fetchMock = vi.fn((url: string, init?: RequestInit) =>
      url.endsWith("/field-proposals")
        ? respondsJson({ data: { propostas: [PROPOSAL] } })
        : respondsJson({ data: { decision: "accepted", campo: "localizador" } }),
    );
    vi.stubGlobal("fetch", fetchMock);
    const onDecide = vi.fn();
    const user = userEvent.setup();

    render(<RevisaoDoDocumento leadId="l1" podeDecidir aoDecidir={onDecide} />);
    await user.click(await screen.findByRole("button", { name: "That's correct, save" }));

    await waitFor(() => expect(onDecide).toHaveBeenCalled());
    const call = fetchMock.mock.calls.find(([url]) => String(url).includes("/field-proposals/p1"));
    expect(call).toBeDefined();
    const bodyLocal = JSON.parse(String(call?.[1]?.body));
    expect(bodyLocal).toEqual({ decision: "accept" });
    expect("valor" in bodyLocal).toBe(false);
  });

  it("⭐ The person CORRECTS and the body carries the typed value — AI can misread", async () => {
    const fetchMock = vi.fn((url: string, init?: RequestInit) =>
      url.endsWith("/field-proposals")
        ? respondsJson({ data: { propostas: [PROPOSAL] } })
        : respondsJson({ data: { decision: "accepted", campo: "localizador" } }),
    );
    vi.stubGlobal("fetch", fetchMock);
    const user = userEvent.setup();

    render(<RevisaoDoDocumento leadId="l1" podeDecidir />);

    const field = await screen.findByRole("textbox", { name: /Correct Localizador/ });
    expect(field).toHaveValue("ABC123");
    await user.clear(field);
    await user.type(field, "XYZ789");
    await user.click(screen.getByRole("button", { name: "That's correct, save" }));

    await waitFor(() =>
      expect(fetchMock.mock.calls.some(([url]) => String(url).includes("/field-proposals/p1"))).toBe(
        true,
      ),
    );
    const callLocal = fetchMock.mock.calls.find(([url]) => String(url).includes("/field-proposals/p1"));
    expect(JSON.parse(String(callLocal?.[1]?.body))).toEqual({
      decision: "accept",
      valor: "XYZ789",
    });
  });

  it("Server 409 for expiration appears on screen and the proposal REMAINS", async () => {
    const fetchMock = vi.fn((url: string, init?: RequestInit) =>
      url.endsWith("/field-proposals")
        ? respondsJson({ data: { propostas: [PROPOSAL] } })
        : respondsJson(
            { error: { message: "This suggestion expired due to its deadline." } },
            false,
            409,
          ),
    );
    vi.stubGlobal("fetch", fetchMock);
    const user = userEvent.setup();

    render(<RevisaoDoDocumento leadId="l1" podeDecidir />);
    await user.click(await screen.findByRole("button", { name: "That's correct, save" }));

    expect(await screen.findByText("This suggestion expired due to its deadline.")).toBeInTheDocument();
    expect(screen.getByText("ABC123")).toBeInTheDocument();
  });

  it("Users unable to edit the card can READ the queue but see no decision button", async () => {
    vi.stubGlobal("fetch", vi.fn(() => respondsJson({ data: { propostas: [PROPOSAL] } })));

    render(<RevisaoDoDocumento leadId="l1" podeDecidir={false} />);

    expect(await screen.findByText("ABC123")).toBeInTheDocument();
    expect(screen.queryByRole("button", { name: "That's correct, save" })).not.toBeInTheDocument();
    expect(screen.queryByRole("textbox")).not.toBeInTheDocument();
  });
});
