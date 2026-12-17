import { QueryClient, QueryClientProvider } from "@tanstack/react-query";
import { render, screen, waitFor } from "@testing-library/react";
import userEvent from "@testing-library/user-event";
import { beforeEach, describe, expect, it, vi } from "vitest";

const post = vi.fn((..._a: unknown[]) => Promise.resolve({ data: {} }));
/** O que a tela já tem cadastrado — o lote confere duplicata contra isto. */
let jaCadastrado: unknown[] = [];
vi.mock("@/lib/api/client", () => ({
  apiClient: {
    get: () => Promise.resolve({ data: jaCadastrado }),
    post: (...a: unknown[]) => post(...a),
    delete: () => Promise.resolve({}),
  },
}));
vi.mock("@/hooks/i18n/useT", () => ({ useT: () => (s: string) => s }));
vi.mock("@/components/feedback/ApiErrorToast", () => ({ showApiError: vi.fn() }));

import { BlockedDays } from "./BlockedDays";

function montar() {
  const qc = new QueryClient({ defaultOptions: { queries: { retry: false } } });
  return render(
    <QueryClientProvider client={qc}>
      <BlockedDays podeEditar />
    </QueryClientProvider>,
  );
}

/** O corpo do único POST que saiu. */
function corpoEnviado(): Record<string, unknown> {
  expect(post).toHaveBeenCalledTimes(1);
  return post.mock.calls[0]?.[1] as Record<string, unknown>;
}

describe("days outside the routine — close and open", () => {
  beforeEach(() => {
    post.mockClear();
    jaCadastrado = [];
  });

  it("closing still sends the ENTIRE day", async () => {
    const u = userEvent.setup();
    montar();

    await u.type(screen.getByLabelText("Day"), "2026-10-01");
    await u.click(screen.getByRole("button", { name: "Close this day" }));

    await waitFor(() => expect(post).toHaveBeenCalled());
    expect(corpoEnviado()).toMatchObject({
      exception_date: "2026-10-01",
      is_unavailable: true,
      start_minute: 0,
      end_minute: 1440,
    });
  });

  it("opening sends is_unavailable false WITH the chosen interval", async () => {
    const u = userEvent.setup();
    montar();

    await u.selectOptions(screen.getByTestId("modo-do-dia"), "abrir");
    await u.type(screen.getByLabelText("Day"), "2026-10-01");
    await u.clear(screen.getByLabelText("From"));
    await u.type(screen.getByLabelText("From"), "14:00");
    await u.clear(screen.getByLabelText("Until"));
    await u.type(screen.getByLabelText("Until"), "18:00");
    await u.click(screen.getByRole("button", { name: "Open this day" }));

    await waitFor(() => expect(post).toHaveBeenCalled());
    expect(corpoEnviado()).toMatchObject({
      exception_date: "2026-10-01",
      is_unavailable: false,
      start_minute: 840,
      end_minute: 1080,
    });
  });

  it("an inverted interval is never submitted", async () => {
    const u = userEvent.setup();
    montar();

    await u.selectOptions(screen.getByTestId("modo-do-dia"), "abrir");
    await u.type(screen.getByLabelText("Day"), "2026-10-01");
    await u.clear(screen.getByLabelText("From"));
    await u.type(screen.getByLabelText("From"), "18:00");
    await u.clear(screen.getByLabelText("Until"));
    await u.type(screen.getByLabelText("Until"), "14:00");

    expect(screen.getByRole("button", { name: "Open this day" })).toBeDisabled();
    expect(post).not.toHaveBeenCalled();
  });

  it("repeats weekly until the end date, one POST per day", async () => {
    const u = userEvent.setup();
    montar();

    await u.selectOptions(screen.getByTestId("modo-do-dia"), "abrir");
    await u.type(screen.getByLabelText("Day"), "2026-10-01");
    await u.clear(screen.getByLabelText("From"));
    await u.type(screen.getByLabelText("From"), "14:00");
    await u.clear(screen.getByLabelText("Until"));
    await u.type(screen.getByLabelText("Until"), "18:00");
    // 01, 08, 15 e 22 de outubro — quatro quintas.
    await u.type(screen.getByLabelText("Repeat every week until (optional)"), "2026-10-22");
    await u.click(screen.getByRole("button", { name: "Open this day" }));

    await waitFor(() => expect(post).toHaveBeenCalledTimes(4));
    expect(post.mock.calls.map((c) => (c[1] as { exception_date: string }).exception_date)).toEqual([
      "2026-10-01",
      "2026-10-08",
      "2026-10-15",
      "2026-10-22",
    ]);
    // Um dia é uma linha: a faixa não pode variar ao longo do lote.
    for (const c of post.mock.calls) {
      expect(c[1]).toMatchObject({ is_unavailable: false, start_minute: 840, end_minute: 1080 });
    }
    expect(await screen.findByTestId("resultado-do-lote")).toHaveTextContent("4");
  });

  it("does not repeat beyond one year, however distant the requested date", async () => {
    const u = userEvent.setup();
    montar();

    await u.selectOptions(screen.getByTestId("modo-do-dia"), "abrir");
    await u.type(screen.getByLabelText("Day"), "2026-10-01");
    // Dez anos: é o dedo escorregando na data, e sem teto viraria 520 linhas.
    await u.type(screen.getByLabelText("Repeat every week until (optional)"), "2036-10-01");
    await u.click(screen.getByRole("button", { name: "Open this day" }));

    await waitFor(() => expect(post).toHaveBeenCalled());
    expect(post.mock.calls.length).toBe(53);
  });

  it("skips existing entries instead of duplicating rows", async () => {
    jaCadastrado = [
      {
        id: "ja-existe",
        exception_date: "2026-10-08",
        is_unavailable: false,
        start_minute: 840,
        end_minute: 1080,
        reason: null,
      },
    ];
    const u = userEvent.setup();
    montar();
    await screen.findByText((text) =>
      text.startsWith(`${new Date("2026-10-08T12:00:00").toLocaleDateString()} · `),
    );

    await u.selectOptions(screen.getByTestId("modo-do-dia"), "abrir");
    await u.type(screen.getByLabelText("Day"), "2026-10-01");
    await u.clear(screen.getByLabelText("From"));
    await u.type(screen.getByLabelText("From"), "14:00");
    await u.clear(screen.getByLabelText("Until"));
    await u.type(screen.getByLabelText("Until"), "18:00");
    await u.type(screen.getByLabelText("Repeat every week until (optional)"), "2026-10-15");
    await u.click(screen.getByRole("button", { name: "Open this day" }));

    // 01, 08 e 15 eram os alvos; o 08 já existia com a MESMA faixa.
    await waitFor(() => expect(post).toHaveBeenCalledTimes(2));
    expect(post.mock.calls.map((c) => (c[1] as { exception_date: string }).exception_date)).toEqual([
      "2026-10-01",
      "2026-10-15",
    ]);
    expect(await screen.findByTestId("resultado-do-lote")).toHaveTextContent("1");
  });
});

describe("days outside the routine — close only some hours", () => {
  beforeEach(() => {
    post.mockClear();
    jaCadastrado = [];
  });

  it("sends is_unavailable true WITH the chosen interval and explains the rest of the day remains available", async () => {
    const u = userEvent.setup();
    montar();

    await u.selectOptions(screen.getByTestId("modo-do-dia"), "fechar-horas");
    expect(screen.getByTestId("explica-fechar-horas")).toHaveTextContent("The rest of the day follows the usual working hours.");
    await u.type(screen.getByLabelText("Day"), "2026-11-03");
    await u.clear(screen.getByLabelText("From"));
    await u.type(screen.getByLabelText("From"), "14:00");
    await u.clear(screen.getByLabelText("Until"));
    await u.type(screen.getByLabelText("Until"), "15:30");
    await u.type(screen.getByLabelText("Reason (optional)"), "Bank");
    await u.click(screen.getByRole("button", { name: "Close these hours" }));

    await waitFor(() => expect(post).toHaveBeenCalled());
    expect(corpoEnviado()).toEqual({
      exception_date: "2026-11-03",
      is_unavailable: true,
      start_minute: 840,
      end_minute: 930,
      reason: "Bank",
    });
  });

  it("an inverted interval is also not submitted when closing hours", async () => {
    const u = userEvent.setup();
    montar();

    await u.selectOptions(screen.getByTestId("modo-do-dia"), "fechar-horas");
    await u.type(screen.getByLabelText("Day"), "2026-11-03");
    await u.clear(screen.getByLabelText("From"));
    await u.type(screen.getByLabelText("From"), "15:00");
    await u.clear(screen.getByLabelText("Until"));
    await u.type(screen.getByLabelText("Until"), "14:00");

    expect(screen.getByRole("button", { name: "Close these hours" })).toBeDisabled();
    expect(post).not.toHaveBeenCalled();
  });

  it("repeats weekly, skipping only the SAME already CLOSED interval — an identical open interval does not count", async () => {
    jaCadastrado = [
      // A mesma faixa, mas ABERTA: é outra coisa, não é duplicata.
      { id: "aberta", exception_date: "2026-11-03", is_unavailable: false, start_minute: 720, end_minute: 780, reason: null },
      // A mesma faixa FECHADA: essa sim já existe.
      { id: "fechada", exception_date: "2026-11-10", is_unavailable: true, start_minute: 720, end_minute: 780, reason: null },
    ];
    const u = userEvent.setup();
    montar();
    await screen.findByText((text) =>
      text.startsWith(`${new Date("2026-11-10T12:00:00").toLocaleDateString()} · `),
    );

    await u.selectOptions(screen.getByTestId("modo-do-dia"), "fechar-horas");
    await u.type(screen.getByLabelText("Day"), "2026-11-03");
    await u.clear(screen.getByLabelText("From"));
    await u.type(screen.getByLabelText("From"), "12:00");
    await u.clear(screen.getByLabelText("Until"));
    await u.type(screen.getByLabelText("Until"), "13:00");
    await u.type(screen.getByLabelText("Repeat every week until (optional)"), "2026-11-17");
    await u.click(screen.getByRole("button", { name: "Close these hours" }));

    await waitFor(() => expect(post).toHaveBeenCalledTimes(2));
    expect(post.mock.calls.map((c) => (c[1] as { exception_date: string }).exception_date)).toEqual([
      "2026-11-03",
      "2026-11-17",
    ]);
    for (const c of post.mock.calls) {
      expect(c[1]).toMatchObject({ is_unavailable: true, start_minute: 720, end_minute: 780 });
    }
  });

  it("the list reports when the interval is CLOSED; a fully closed day remains unlabeled", async () => {
    jaCadastrado = [
      { id: "1", exception_date: "2026-11-03", is_unavailable: true, start_minute: 840, end_minute: 900, reason: "Bank" },
      { id: "2", exception_date: "2026-11-04", is_unavailable: true, start_minute: 0, end_minute: 1440, reason: null },
      { id: "3", exception_date: "2026-11-07", is_unavailable: false, start_minute: 840, end_minute: 900, reason: null },
    ];
    montar();

    const itens = await screen.findAllByRole("listitem");
    expect(itens.map((li) => li.textContent?.replace(/^[^·]*· /, "").replace(/Reopen$/, ""))).toEqual([
      "14:00–15:00 · closed during these hours · Bank",
      "all day",
      "14:00–15:00 · open as an exception",
    ]);
  });
});
