import { QueryClient, QueryClientProvider } from "@tanstack/react-query";
import { fireEvent, render, screen, waitFor } from "@testing-library/react";
import { beforeEach, describe, expect, it, vi } from "vitest";

import { ApiError } from "@/lib/api/types";
import { toast } from "sonner";

import { ChannelHistorico } from "./ChannelHistorico";

const get = vi.fn();
const post = vi.fn();
vi.mock("@/lib/api/client", () => ({ apiClient: { get: (...a: unknown[]) => get(...a), post: (...a: unknown[]) => post(...a) } }));
vi.mock("sonner", () => ({ toast: { success: vi.fn(), error: vi.fn() } }));

const preview = { conversas: 12, mensagens: 340, audios: 20, imagens: 5, desde: "2026-09-20T00:00:00Z", parcial: false };
const response = (store: boolean, importLocal: unknown) => ({ data: { guardar_historico: store, importacao: importLocal } });

function screenLocal() {
  const qc = new QueryClient({ defaultOptions: { queries: { retry: false } } });
  return render(
    <QueryClientProvider client={qc}>
      <ChannelHistorico channelId="c1" />
    </QueryClientProvider>,
  );
}

beforeEach(() => {
  get.mockReset();
  post.mockReset();
  vi.mocked(toast.error).mockReset();
});

describe("Channel history", () => {
  it("Without guardar_historico, shows the notice and hides the button", async () => {
    get.mockResolvedValue(response(false, null));
    screenLocal();
    expect(await screen.findByText(/Turn on 'Keep history' and connect the number again/)).toBeInTheDocument();
    expect(screen.queryByRole("button", { name: "View preview" })).toBeNull();
  });

  it("The preview shows all four numbers and the AI statement", async () => {
    get.mockResolvedValue(response(true, { id: "i1", status: "previa", dias: 30, previa: preview }));
    screenLocal();
    expect(await screen.findByText("12 conversations, 340 messages, 20 audios and 5 images")).toBeInTheDocument();
    expect(screen.getByText("No old message will be answered by the AI or trigger automations.")).toBeInTheDocument();
    expect(screen.getByText("Old audios and images that WhatsApp no longer keeps appear as unavailable.")).toBeInTheDocument();
    expect(screen.getByRole("button", { name: "Import" })).toBeInTheDocument();
  });

  it("A partial preview uses the at-least wording", async () => {
    get.mockResolvedValue(response(true, { id: "i1", status: "previa", dias: 90, previa: { ...preview, parcial: true } }));
    screenLocal();
    expect(await screen.findByText("At least 12 conversations, 340 messages, 20 audios and 5 images")).toBeInTheDocument();
  });

  it("Clicking import uses the preview ID from GET", async () => {
    get.mockResolvedValue(response(true, { id: "i1", status: "previa", dias: 30, previa: preview }));
    post.mockResolvedValue({ data: { importacao: { id: "i1", status: "rodando" } } });
    screenLocal();
    fireEvent.click(await screen.findByRole("button", { name: "Import" }));
    await waitFor(() => expect(post).toHaveBeenCalledWith("/api/v1/channel-sessions/c1/historico", { acao: "importar", importacaoId: "i1" }, expect.anything()));
  });

  it("While running, shows progress and the cancel button", async () => {
    get.mockResolvedValue(response(true, { id: "i1", status: "rodando", dias: 30, previa: preview, conversas_feitas: 4 }));
    screenLocal();
    expect(await screen.findByText("Importing: 4 of 12 conversations")).toBeInTheDocument();
    expect(screen.getByRole("button", { name: "Cancel" })).toBeInTheDocument();
  });

  it("The period offers 30, 90, 180 and 365 days and requests the selected preview", async () => {
    get.mockResolvedValue(response(true, null));
    post.mockResolvedValue({ data: {} });
    screenLocal();
    const period = await screen.findByRole("combobox", { name: "Period: last 30, 90, 180 or 365 days" });
    expect([...(period as HTMLSelectElement).options].map((o) => o.value)).toEqual(["30", "90", "180", "365"]);
    fireEvent.change(period, { target: { value: "180" } });
    fireEvent.click(screen.getByRole("button", { name: "View preview" }));
    await waitFor(() => expect(post).toHaveBeenCalled());
    expect(post.mock.calls[0]![1]).toMatchObject({ acao: "previa", dias: 180 });
  });

  it("Requesting a preview shows the counting state; a channel error shows its explanation", async () => {
    get.mockResolvedValue(response(true, null));
    post.mockRejectedValue(new Error("502"));
    screenLocal();
    fireEvent.click(await screen.findByRole("button", { name: "View preview" }));
    expect(await screen.findByText("Counting the conversations…")).toBeInTheDocument();
    expect(await screen.findByText("We couldn't reach the number right now. Try again in a moment.")).toBeInTheDocument();
  });

  it("An error status shows the explanation and retry resumes", async () => {
    get.mockResolvedValue(response(true, { id: "i1", status: "erro", dias: 30, previa: preview, erro: "x" }));
    post.mockResolvedValue({ data: { importacao: { id: "i1", status: "rodando" } } });
    screenLocal();
    expect(await screen.findByText("The import stopped because of an error.")).toBeInTheDocument();
    fireEvent.click(screen.getByRole("button", { name: "Try again" }));
    await waitFor(() => expect(post).toHaveBeenCalledWith("/api/v1/channel-sessions/c1/historico", { acao: "retomar", importacaoId: "i1" }, expect.anything()));
  });

  it("An error status shows the summarized error without naming the transport and allows cancellation", async () => {
    const long = `messages_consulta: ${["wa", "ha"].join("")} devolveu 414 Request-URI Too Large ${"x".repeat(300)}`;
    get.mockResolvedValue(response(true, { id: "i1", status: "erro", dias: 30, previa: preview, erro: long }));
    post.mockResolvedValue({ data: { importacao: { id: "i1", status: "cancelada" } } });
    const { container } = screenLocal();
    const detail = await screen.findByText(/^Detail: messages_consulta: canal devolveu 414/);
    expect(detail.textContent!.length).toBeLessThan(200);
    expect(container.textContent).not.toMatch(new RegExp(["wa", "ha"].join(""), "i"));
    fireEvent.click(screen.getByRole("button", { name: "Cancel" }));
    await waitFor(() => expect(post).toHaveBeenCalledWith("/api/v1/channel-sessions/c1/historico", { acao: "cancelar", importacaoId: "i1" }, expect.anything()));
  });

  it("409 during an action reports that the import changed and reloads state", async () => {
    get.mockResolvedValue(response(true, { id: "i1", status: "erro", dias: 30, previa: preview, erro: "x" }));
    post.mockRejectedValue(new ApiError(409, "invalid_state_transition", undefined, "r1"));
    screenLocal();
    fireEvent.click(await screen.findByRole("button", { name: "Try again" }));
    await waitFor(() =>
      expect(toast.error).toHaveBeenCalledWith("The import changed while you were looking. The screen was updated with the current state."),
    );
    await waitFor(() => expect(get).toHaveBeenCalledTimes(2));
  });

  it("Network failure during an action shows the number-specific explanation and reloads", async () => {
    get.mockResolvedValue(response(true, { id: "i1", status: "rodando", dias: 30, previa: preview, conversas_feitas: 1 }));
    post.mockRejectedValue(new Error("fetch failed"));
    screenLocal();
    fireEvent.click(await screen.findByRole("button", { name: "Cancel" }));
    await waitFor(() =>
      expect(toast.error).toHaveBeenCalledWith("We couldn't reach the number right now. Try again in a moment."),
    );
    await waitFor(() => expect(get).toHaveBeenCalledTimes(2));
  });

  it("409 when requesting preview reports an import change, not an unresponsive number", async () => {
    get.mockResolvedValue(response(true, null));
    post.mockRejectedValue(new ApiError(409, "state_conflict", undefined, "r1"));
    screenLocal();
    fireEvent.click(await screen.findByRole("button", { name: "View preview" }));
    expect(await screen.findByText("The import changed while you were looking. The screen was updated with the current state.")).toBeInTheDocument();
    expect(screen.queryByText("We couldn't reach the number right now. Try again in a moment.")).toBeNull();
    await waitFor(() => expect(get).toHaveBeenCalledTimes(2));
  });

  it("Completion shows the summary and allows a new preview", async () => {
    get.mockResolvedValue(response(true, { id: "i1", status: "concluida", dias: 30, previa: preview, mensagens_gravadas: 300, midias_indisponiveis: 7 }));
    screenLocal();
    expect(await screen.findByText("Import completed")).toBeInTheDocument();
    expect(screen.getByText("300 messages brought in; 7 audios or images were no longer available.")).toBeInTheDocument();
    expect(screen.getByRole("button", { name: "View preview" })).toBeInTheDocument();
  });

  it("No wording mentions the transport", async () => {
    get.mockResolvedValue(response(true, { id: "i1", status: "previa", dias: 30, previa: preview }));
    const { container } = screenLocal();
    await screen.findByText(/12 conversations, 340 messages, 20 audios and 5 images/);
    expect(container.textContent).not.toMatch(new RegExp(["wa", "ha"].join(""), "i"));
  });
});
