import { describe, expect, it, vi, beforeEach, afterEach } from "vitest";
import { render, screen, waitFor } from "@testing-library/react";
import userEvent from "@testing-library/user-event";

import { TextoRetidoDaMensagem } from "./TextoRetidoDaMensagem";

const TEXT_FICTITIOUS = "combinado fictício de teste, 3 caixas";

function response(status: number, bodyLocal: unknown): Response {
  return {
    ok: status >= 200 && status < 300,
    status,
    json: async () => bodyLocal,
    text: async () => JSON.stringify(bodyLocal),
  } as unknown as Response;
}

const fetchMock = vi.fn();

beforeEach(() => {
  fetchMock.mockReset();
  vi.stubGlobal("fetch", fetchMock);
});

afterEach(() => {
  vi.unstubAllGlobals();
});

describe("Verifying", () => {
  it("Shows permission verification while the server decides, then reveals", async () => {
    let release: (r: Response) => void = () => undefined;
    fetchMock.mockImplementation(
      () => new Promise<Response>((resolve) => { release = resolve; }),
    );

    const user = userEvent.setup();
    render(<TextoRetidoDaMensagem mensagemId="m1" />);

    await user.click(screen.getByRole("button", { name: "View withheld text" }));
    expect(screen.getByRole("status")).toHaveTextContent("Checking permission…");
    expect(screen.queryByRole("button", { name: "View withheld text" })).not.toBeInTheDocument();

    release(response(200, { data: { texto: TEXT_FICTITIOUS } }));

    await waitFor(() => expect(screen.getByTestId("texto-retido")).toHaveTextContent(TEXT_FICTITIOUS));
  });

  it("Requests text through a per-message route without a body", async () => {
    fetchMock.mockResolvedValue(response(200, { data: { texto: TEXT_FICTITIOUS } }));
    const user = userEvent.setup();
    render(<TextoRetidoDaMensagem mensagemId="m1" />);

    await user.click(screen.getByRole("button", { name: "View withheld text" }));

    const [url, init] = fetchMock.mock.calls[0] as [string, RequestInit];
    expect(url).toBe("/api/v1/messages/m1/texto-retido");
    expect(init.method).toBe("POST");
    expect(init.body).toBeUndefined();
  });
});

describe("Without permission", () => {
  it("403 becomes the rejection wording and NO text appears", async () => {
    fetchMock.mockResolvedValue(
      response(403, { error: { code: "forbidden_role", message: "You don't have permission to see this text." } }),
    );

    const user = userEvent.setup();
    render(<TextoRetidoDaMensagem mensagemId="m1" />);
    await user.click(screen.getByRole("button", { name: "View withheld text" }));

    await waitFor(() =>
      expect(screen.getByRole("status")).toHaveTextContent("You don't have permission to see this text"),
    );
    expect(screen.queryByTestId("texto-retido")).not.toBeInTheDocument();
    expect(document.body.textContent).not.toContain(TEXT_FICTITIOUS);
  });
});

describe("Text unavailable", () => {
  it("409 becomes the text-unavailable message", async () => {
    fetchMock.mockResolvedValue(
      response(409, { error: { code: "texto_indisponivel", message: "Text not available." } }),
    );

    const user = userEvent.setup();
    render(<TextoRetidoDaMensagem mensagemId="m1" />);
    await user.click(screen.getByRole("button", { name: "View withheld text" }));

    await waitFor(() => expect(screen.getByRole("status")).toHaveTextContent("Text not available"));
  });

  it("Network failure does not become a permission denial", async () => {
    fetchMock.mockRejectedValue(new Error("rede caiu"));

    const user = userEvent.setup();
    render(<TextoRetidoDaMensagem mensagemId="m1" />);
    await user.click(screen.getByRole("button", { name: "View withheld text" }));

    await waitFor(() => expect(screen.getByRole("status")).toHaveTextContent("Text not available"));
    expect(document.body.textContent).not.toContain("permissão para ver");
  });
});

describe("Revealed", () => {
  it("Text replaces the button and the button does not return", async () => {
    fetchMock.mockResolvedValue(response(200, { data: { texto: TEXT_FICTITIOUS } }));

    const user = userEvent.setup();
    render(<TextoRetidoDaMensagem mensagemId="m1" />);
    await user.click(screen.getByRole("button", { name: "View withheld text" }));

    await waitFor(() => expect(screen.getByTestId("texto-retido")).toBeInTheDocument());
    expect(screen.queryByRole("button", { name: "View withheld text" })).not.toBeInTheDocument();
  });

  it("200 without text means unavailable, not an empty screen", async () => {
    fetchMock.mockResolvedValue(response(200, { data: { texto: "" } }));

    const user = userEvent.setup();
    render(<TextoRetidoDaMensagem mensagemId="m1" />);
    await user.click(screen.getByRole("button", { name: "View withheld text" }));

    await waitFor(() => expect(screen.getByRole("status")).toHaveTextContent("Text not available"));
  });
});
