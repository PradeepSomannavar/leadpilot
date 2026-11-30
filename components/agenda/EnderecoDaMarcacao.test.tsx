import { QueryClient, QueryClientProvider } from "@tanstack/react-query";
import { render, screen, waitFor } from "@testing-library/react";
import userEvent from "@testing-library/user-event";
import { useState, type ReactNode } from "react";
import { beforeEach, describe, expect, it, vi } from "vitest";

import { EnderecoDaMarcacao } from "./EnderecoDaMarcacao";

const get = vi.fn();
const post = vi.fn();
vi.mock("@/lib/api/client", () => ({
  apiClient: { get: (...a: unknown[]) => get(...a), post: (...a: unknown[]) => post(...a) },
}));
vi.mock("@/hooks/i18n/useT", () => ({ useT: () => (s: string) => s }));

function envolver(ui: ReactNode) {
  const qc = new QueryClient({ defaultOptions: { queries: { retry: false } } });
  return render(<QueryClientProvider client={qc}>{ui}</QueryClientProvider>);
}

function Campo({ onChange = vi.fn() }: { onChange?: (s: string) => void }) {
  const [value, setValue] = useState("");
  return (
    <EnderecoDaMarcacao
      value={value}
      onChange={(s) => {
        setValue(s);
        onChange(s);
      }}
    />
  );
}

beforeEach(() => {
  vi.clearAllMocks();
  get.mockResolvedValue({ data: { addresses: ["Sala 1", "Unidade Centro"] } });
  post.mockResolvedValue({ data: { address: "Sala 2" } });
});

describe("EnderecoDaMarcacao", () => {
  it("filters previously used addresses while typing", async () => {
    const user = userEvent.setup();
    envolver(<Campo />);

    await user.type(screen.getByLabelText(/Address/i), "Sala");

    await waitFor(() => expect(screen.getByRole("option", { name: "Sala 1" })).toBeInTheDocument());
    expect(screen.queryByRole("option", { name: "Unidade Centro" })).not.toBeInTheDocument();
  });

  it("offers saving when the text is not yet in the list", async () => {
    get.mockResolvedValue({ data: { addresses: ["Sala 1"] } });
    const user = userEvent.setup();
    envolver(<Campo />);

    await user.type(screen.getByLabelText(/Address/i), "Sala 2");

    await waitFor(() =>
      expect(screen.getByTestId("salvar-endereco")).toBeInTheDocument(),
    );
  });

  it("does NOT offer saving when the text is already a known address", async () => {
    const user = userEvent.setup();
    envolver(<Campo />);

    await user.type(screen.getByLabelText(/Address/i), "Sala 1");

    await waitFor(() => expect(screen.getByRole("option", { name: "Sala 1" })).toBeInTheDocument());
    expect(screen.queryByTestId("salvar-endereco")).not.toBeInTheDocument();
  });

  it("choosing from the list fills the field", async () => {
    const onChange = vi.fn();
    const user = userEvent.setup();
    envolver(<Campo onChange={onChange} />);

    await user.type(screen.getByLabelText(/Address/i), "Sala");
    await waitFor(() => expect(screen.getByRole("option", { name: "Sala 1" })).toBeInTheDocument());
    await user.click(screen.getByRole("option", { name: "Sala 1" }));

    expect(onChange).toHaveBeenCalledWith("Sala 1");
  });

  it("saving records the entered text and returns the chosen address", async () => {
    get.mockResolvedValue({ data: { addresses: [] } });
    const onChange = vi.fn();
    const user = userEvent.setup();
    envolver(<Campo onChange={onChange} />);

    await user.type(screen.getByLabelText(/Address/i), "Sala 2");
    await waitFor(() => expect(screen.getByTestId("salvar-endereco")).toBeInTheDocument());
    await user.click(screen.getByTestId("salvar-endereco"));

    await waitFor(() => expect(post).toHaveBeenCalled());
    expect(post.mock.calls[0]?.[1]).toEqual({ address: "Sala 2" });
    expect(onChange).toHaveBeenCalledWith("Sala 2");
  });
});
